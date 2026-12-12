use super::*;
use axum::{
    extract::{
        Path, Query,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::HeaderMap,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::{interval, timeout};

fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "Room or invitation unavailable")
}
#[derive(Deserialize)]
pub struct Name {
    name: String,
}
#[derive(Serialize)]
pub struct Room {
    id: i64,
    name: String,
    owner: bool,
}

pub async fn list(State(app): State<App>, headers: HeaderMap) -> Api<Json<Vec<Room>>> {
    let user = auth::account(&app, auth::bearer(&headers)?).await?;
    let rows:Vec<(i64,String,bool)>=sqlx::query_as("SELECT r.id,r.name,r.owner=$1 FROM orbit4.rooms r JOIN orbit4.members m ON r.id=m.room WHERE m.account=$1 ORDER BY r.id")
        .bind(user).fetch_all(&app.db).await?;
    Ok(Json(
        rows.into_iter()
            .map(|(id, name, owner)| Room { id, name, owner })
            .collect(),
    ))
}
pub async fn create(
    State(app): State<App>,
    headers: HeaderMap,
    Json(input): Json<Name>,
) -> Api<Json<Room>> {
    let user = auth::account(&app, auth::bearer(&headers)?).await?;
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(bad("Room names must contain 1–80 characters"));
    }
    let mut tx = app.db.begin().await?;
    let id = sqlx::query_scalar("INSERT INTO orbit4.rooms(name,owner) VALUES($1,$2) RETURNING id")
        .bind(name)
        .bind(user)
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO orbit4.members VALUES($1,$2)")
        .bind(id)
        .bind(user)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(Room {
        id,
        name: name.into(),
        owner: true,
    }))
}
pub async fn invite(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Api<Json<Value>> {
    let user = auth::account(&app, auth::bearer(&headers)?).await?;
    let code = auth::token();
    let result=sqlx::query("INSERT INTO orbit4.invites(digest,room) SELECT $1,id FROM orbit4.rooms WHERE id=$2 AND owner=$3")
        .bind(auth::digest(&code)).bind(id).bind(user).execute(&app.db).await?;
    if result.rows_affected() == 0 {
        return Err(missing());
    }
    Ok(Json(json!({"code":code})))
}
#[derive(Deserialize)]
pub struct Invite {
    code: String,
}
pub async fn join(
    State(app): State<App>,
    headers: HeaderMap,
    Json(input): Json<Invite>,
) -> Api<Json<Value>> {
    let user = auth::account(&app, auth::bearer(&headers)?).await?;
    let mut tx = app.db.begin().await?;
    let room: i64 = sqlx::query_scalar(
        "DELETE FROM orbit4.invites WHERE digest=$1 AND expires>now() RETURNING room",
    )
    .bind(auth::digest(input.code.trim()))
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(missing)?;
    sqlx::query("INSERT INTO orbit4.members VALUES($1,$2) ON CONFLICT DO NOTHING")
        .bind(room)
        .bind(user)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"id":room})))
}
pub async fn membership(app: &App, user: i64, room: i64) -> Api<()> {
    sqlx::query_scalar::<_, i32>("SELECT 1 FROM orbit4.members WHERE account=$1 AND room=$2")
        .bind(user)
        .bind(room)
        .fetch_optional(&app.db)
        .await?
        .ok_or_else(missing)?;
    Ok(())
}
#[derive(Deserialize)]
pub struct Draft {
    nonce: String,
    body: String,
}
pub async fn send(
    State(app): State<App>,
    headers: HeaderMap,
    Path(room): Path<i64>,
    Json(input): Json<Draft>,
) -> Api<Json<Value>> {
    let user = auth::account(&app, auth::bearer(&headers)?).await?;
    if !(1..=64).contains(&input.nonce.len())
        || !input
            .nonce
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || input.body.trim().is_empty()
        || input.body.chars().count() > 4000
    {
        return Err(bad("Invalid message or acknowledgement key"));
    }
    let mut tx = app.db.begin().await?;
    // Serialize only writers for this room so committed order matches the history cursor.
    let last:i64=sqlx::query_scalar("SELECT last_seq FROM orbit4.rooms r JOIN orbit4.members m ON m.room=r.id WHERE r.id=$1 AND m.account=$2 FOR UPDATE OF r FOR SHARE OF m")
        .bind(room).bind(user).fetch_optional(&mut *tx).await?.ok_or_else(missing)?;
    let old: Option<(i64, String)> = sqlx::query_as(
        "SELECT seq,body FROM orbit4.messages WHERE room=$1 AND sender=$2 AND nonce=$3",
    )
    .bind(room)
    .bind(user)
    .bind(&input.nonce)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((seq, text)) = old {
        if text != input.body {
            return Err(Error(
                StatusCode::CONFLICT,
                "Acknowledgement key already used",
            ));
        }
        return Ok(Json(json!({"seq":seq})));
    }
    let seq = last + 1;
    sqlx::query("UPDATE orbit4.rooms SET last_seq=$2 WHERE id=$1")
        .bind(room)
        .bind(seq)
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO orbit4.messages(room,seq,sender,nonce,body) VALUES($1,$2,$3,$4,$5)")
        .bind(room)
        .bind(seq)
        .bind(user)
        .bind(input.nonce)
        .bind(input.body)
        .execute(&mut *tx)
        .await?;
    sqlx::query("SELECT pg_notify('orbit_room_updates',$1)")
        .bind(room.to_string())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"seq":seq})))
}

#[derive(Deserialize)]
pub struct Cursor {
    after: Option<i64>,
    before: Option<i64>,
}
#[derive(Serialize)]
pub struct Entry {
    seq: i64,
    username: String,
    body: String,
    created_ms: i64,
}
pub async fn history(
    State(app): State<App>,
    headers: HeaderMap,
    Path(room): Path<i64>,
    Query(cursor): Query<Cursor>,
) -> Api<Json<Vec<Entry>>> {
    let user = auth::account(&app, auth::bearer(&headers)?).await?;
    membership(&app, user, room).await?;
    if cursor.after.is_some() && cursor.before.is_some() {
        return Err(bad("Choose one history cursor"));
    }
    let (page, order) = if cursor.after.is_some() {
        ("m.seq>$2", "ASC")
    } else {
        ("m.seq<$2", "DESC")
    };
    let limit = cursor.after.or(cursor.before).unwrap_or(i64::MAX);
    let query = format!(
        "SELECT m.seq,a.username,m.body,(extract(epoch FROM m.created)*1000)::bigint FROM orbit4.messages m JOIN orbit4.accounts a ON a.id=m.sender JOIN orbit4.members p ON p.room=m.room AND p.account=$3 WHERE m.room=$1 AND {page} ORDER BY m.seq {order} LIMIT 100"
    );
    let mut rows: Vec<(i64, String, String, i64)> = sqlx::query_as(&query)
        .bind(room)
        .bind(limit)
        .bind(user)
        .fetch_all(&app.db)
        .await?;
    if cursor.after.is_none() {
        rows.reverse();
    }
    Ok(Json(
        rows.into_iter()
            .map(|(seq, username, body, created_ms)| Entry {
                seq,
                username,
                body,
                created_ms,
            })
            .collect(),
    ))
}

pub async fn live(
    State(app): State<App>,
    Path(room): Path<i64>,
    upgrade: WebSocketUpgrade,
) -> Response {
    upgrade
        .max_message_size(256)
        .max_frame_size(256)
        .on_upgrade(move |socket| subscribe(socket, app, room))
}
async fn subscribe(mut socket: WebSocket, app: App, room: i64) {
    let Ok(Some(Ok(Message::Text(key)))) = timeout(Duration::from_secs(5), socket.recv()).await
    else {
        return;
    };
    if key.len() != 64 {
        return;
    }
    let mut events = app.events.subscribe();
    let mut heartbeat = interval(Duration::from_secs(20));
    loop {
        tokio::select! {
            _ = heartbeat.tick() => {},
            event = events.recv() => match event {
                Ok(id) if id!=0 && id!=room => continue,
                Err(broadcast::error::RecvError::Closed) => return,
                _ => {}
            },
            message=socket.recv() => match message {Some(Ok(Message::Pong(_)|Message::Ping(_)))=>continue,_=>return}
        }
        let Ok(user) = auth::account(&app, &key).await else {
            return;
        };
        if membership(&app, user, room).await.is_err() {
            return;
        }
        // Reconcile against durable history on connect, commit, signal loss and idle heartbeat.
        if !matches!(
            timeout(
                Duration::from_secs(5),
                socket.send(Message::Text("sync".into()))
            )
            .await,
            Ok(Ok(()))
        ) {
            return;
        }
    }
}
