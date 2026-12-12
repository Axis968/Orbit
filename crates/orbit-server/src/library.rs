use super::*;
use axum::{
    extract::{Path, Query},
    http::HeaderMap,
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
pub struct Filter {
    q: Option<String>,
    offset: Option<i64>,
}

type Hit = (i64, String, i64, String, String);
fn hits(rows: Vec<Hit>) -> Json<Vec<Value>> {
    Json(rows.into_iter().map(|(room,name,seq,username,body)|json!({"room":room,"name":name,"seq":seq,"username":username,"body":body})).collect())
}
pub async fn search(
    State(app): State<App>,
    headers: HeaderMap,
    Query(f): Query<Filter>,
) -> Api<Json<Vec<Value>>> {
    let user = auth::account(&app, auth::bearer(&headers)?).await?;
    let q = f.q.unwrap_or_default();
    if q.trim().is_empty() || q.len() > 256 {
        return Err(bad("Enter a query of up to 256 bytes"));
    }
    let rows=sqlx::query_as("SELECT r.id,r.name,m.seq,a.username,m.body FROM orbit4.messages m JOIN orbit4.rooms r ON r.id=m.room JOIN orbit4.members p ON p.room=r.id AND p.account=$1 JOIN orbit4.accounts a ON a.id=m.sender WHERE to_tsvector('simple',m.body) @@ websearch_to_tsquery('simple',$2) ORDER BY m.created DESC,m.room,m.seq DESC LIMIT 50 OFFSET $3")
        .bind(user).bind(q).bind(f.offset.unwrap_or_default().max(0)).fetch_all(&app.db).await?;
    Ok(hits(rows))
}
pub async fn saved(
    State(app): State<App>,
    headers: HeaderMap,
    Query(f): Query<Filter>,
) -> Api<Json<Vec<Value>>> {
    let user = auth::account(&app, auth::bearer(&headers)?).await?;
    let rows=sqlx::query_as("SELECT r.id,r.name,m.seq,a.username,m.body FROM orbit4.bookmarks b JOIN orbit4.members p ON p.account=b.account AND p.room=b.room JOIN orbit4.rooms r ON r.id=b.room JOIN orbit4.messages m ON m.room=b.room AND m.seq=b.seq JOIN orbit4.accounts a ON a.id=m.sender WHERE b.account=$1 ORDER BY b.saved_at DESC,b.room,b.seq DESC LIMIT 50 OFFSET $2")
        .bind(user).bind(f.offset.unwrap_or_default().max(0)).fetch_all(&app.db).await?;
    Ok(hits(rows))
}
pub async fn save(
    State(app): State<App>,
    headers: HeaderMap,
    Path((room, seq)): Path<(i64, i64)>,
) -> Api<StatusCode> {
    let user = auth::account(&app, auth::bearer(&headers)?).await?;
    let saved:Option<i64>=sqlx::query_scalar("INSERT INTO orbit4.bookmarks(account,room,seq) SELECT p.account,m.room,m.seq FROM orbit4.members p JOIN orbit4.messages m ON m.room=p.room WHERE p.account=$1 AND m.room=$2 AND m.seq=$3 ON CONFLICT(account,room,seq) DO UPDATE SET account=excluded.account RETURNING seq")
        .bind(user).bind(room).bind(seq).fetch_optional(&app.db).await?;
    saved.ok_or(Error(StatusCode::NOT_FOUND, "Message unavailable"))?;
    Ok(StatusCode::NO_CONTENT)
}
pub async fn remove(
    State(app): State<App>,
    headers: HeaderMap,
    Path((room, seq)): Path<(i64, i64)>,
) -> Api<StatusCode> {
    let user = auth::account(&app, auth::bearer(&headers)?).await?;
    sqlx::query("DELETE FROM orbit4.bookmarks WHERE account=$1 AND room=$2 AND seq=$3")
        .bind(user)
        .bind(room)
        .bind(seq)
        .execute(&app.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
