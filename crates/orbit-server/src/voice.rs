use super::*;
use axum::extract::{
    Path,
    ws::{Message, WebSocket, WebSocketUpgrade},
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use serde_json::{Value, json};
use sha1::Sha1;
use std::{
    collections::HashMap,
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::{
    sync::mpsc,
    time::{interval, timeout},
};

type Directory = HashMap<i64, HashMap<String, Peer>>;
pub type Calls = Arc<Mutex<Directory>>;
pub struct Peer {
    name: String,
    deliver: mpsc::Sender<Value>,
}
pub struct Ice {
    stun: Option<String>,
    turn: Option<(String, String)>,
    relay: bool,
}
fn check_endpoint(raw: &str, relay: bool) -> Result<()> {
    let (scheme, rest) = raw
        .split_once(':')
        .ok_or_else(|| anyhow::anyhow!("invalid ICE scheme"))?;
    anyhow::ensure!(
        if relay {
            matches!(scheme, "turn" | "turns")
        } else {
            scheme == "stun"
        },
        "incorrect ICE scheme"
    );
    let (authority, transport) = rest
        .split_once('?')
        .map_or((rest, None), |(a, b)| (a, Some(b)));
    anyhow::ensure!(
        !authority.is_empty()
            && !authority.contains(['@', '/', '#', '\\', '%'])
            && !authority.chars().any(char::is_whitespace),
        "invalid ICE authority"
    );
    let url = url::Url::parse(&format!("http://{authority}"))?;
    anyhow::ensure!(
        url.host().is_some() && url.port() != Some(0),
        "invalid ICE host or port"
    );
    anyhow::ensure!(
        transport.is_none()
            || relay
                && (transport == Some("transport=tcp")
                    || scheme == "turn" && transport == Some("transport=udp")),
        "invalid ICE transport"
    );
    Ok(())
}
impl Ice {
    pub fn load() -> Result<Self> {
        let stun = env::var("ORBIT_STUN_URL").ok();
        if let Some(s) = &stun {
            check_endpoint(s, false)?;
        }
        let turn = match (
            env::var("ORBIT_TURN_URL").ok(),
            env::var("ORBIT_TURN_SECRET").ok(),
        ) {
            (Some(url), Some(secret)) if !secret.is_empty() => {
                check_endpoint(&url, true)?;
                Some((url, secret))
            }
            (None, None) => None,
            _ => anyhow::bail!("TURN requires both URL and shared secret"),
        };
        let policy = env::var("ORBIT_ICE_POLICY").unwrap_or_else(|_| "all".into());
        anyhow::ensure!(
            policy == "all" || policy == "relay" && turn.is_some(),
            "invalid relay policy"
        );
        Ok(Self {
            stun,
            turn,
            relay: policy == "relay",
        })
    }
    fn config(&self, user: i64) -> Value {
        let mut servers = Vec::new();
        if let Some(url) = &self.stun {
            servers.push(json!({"urls":url}));
        }
        if let Some((url, secret)) = &self.turn {
            let expires = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs()
                + 3600;
            let name = format!("{expires}:{user}");
            let mut mac = Hmac::<Sha1>::new_from_slice(secret.as_bytes())
                .expect("HMAC supports any key length");
            mac.update(name.as_bytes());
            servers.push(json!({"urls":url,"username":name,"credential":STANDARD.encode(mac.finalize().into_bytes())}));
        }
        json!({"iceServers":servers,"iceTransportPolicy":if self.relay{"relay"}else{"all"}})
    }
}
pub async fn call(
    State(app): State<App>,
    Path(room): Path<i64>,
    upgrade: WebSocketUpgrade,
) -> Response {
    upgrade
        .max_frame_size(65536)
        .max_message_size(65536)
        .on_upgrade(move |ws| run(ws, app, room))
}
#[derive(Deserialize)]
struct Signal {
    to: String,
    signal: Value,
}
async fn emit(ws: &mut WebSocket, payload: Value) -> bool {
    matches!(
        timeout(
            Duration::from_secs(3),
            ws.send(Message::Text(payload.to_string().into()))
        )
        .await,
        Ok(Ok(()))
    )
}
async fn run(mut ws: WebSocket, app: App, room: i64) {
    let Ok(Some(Ok(Message::Text(key)))) = timeout(Duration::from_secs(5), ws.recv()).await else {
        return;
    };
    if key.len() != 64 {
        return;
    }
    let Ok(user) = auth::account(&app, &key).await else {
        return;
    };
    if rooms::membership(&app, user, room).await.is_err() {
        return;
    }
    let Ok(name) =
        sqlx::query_scalar::<_, String>("SELECT username FROM orbit4.accounts WHERE id=$1")
            .bind(user)
            .fetch_one(&app.db)
            .await
    else {
        return;
    };
    let id = auth::token();
    let (deliver, mut inbox) = mpsc::channel(48);
    let peers = {
        let Ok(mut directory) = app.calls.lock() else {
            return;
        };
        let group = directory.entry(room).or_default();
        if group.len() >= 8 {
            return;
        }
        let peers: Vec<_> = group
            .iter()
            .map(|(id, p)| json!({"id":id,"name":p.name}))
            .collect();
        group.insert(
            id.clone(),
            Peer {
                name: name.clone(),
                deliver,
            },
        );
        peers
    };
    let mut budget = (Instant::now(), 0);
    let mut heartbeat = interval(Duration::from_secs(10));
    if emit(
        &mut ws,
        json!({"type":"ready","peers":peers,"ice":app.ice.config(user)}),
    )
    .await
    {
        loop {
            tokio::select! {
                _=heartbeat.tick()=>{if auth::account(&app,&key).await.is_err() || rooms::membership(&app,user,room).await.is_err(){break;}},
                msg=inbox.recv()=>{let Some(msg)=msg else{break;};if !emit(&mut ws,msg).await{break;}},
                msg=ws.recv()=>{
                    let Some(Ok(msg))=msg else{break;};let Message::Text(raw)=msg else{if matches!(msg,Message::Close(_)){break;}continue;};
                    if budget.0.elapsed()>Duration::from_secs(10){budget=(Instant::now(),0);}
                    budget.1+=1;if budget.1>200{break;}
                    let Ok(packet)=serde_json::from_str::<Signal>(&raw) else{break;};
                    if packet.to==id || packet.to.len()!=64{break;}
                    let s=&packet.signal;
                    if !(s.get("candidate").is_some_and(Value::is_object) || s.get("description").is_some_and(|v|
                        matches!(v.get("type").and_then(Value::as_str),Some("offer"|"answer")) && v.get("sdp").is_some_and(Value::is_string))){break;}
                    if auth::account(&app,&key).await.is_err() || rooms::membership(&app,user,room).await.is_err(){break;}
                    let Ok(directory)=app.calls.lock() else{break;};
                    if let Some(peer)=directory.get(&room).and_then(|g|g.get(&packet.to)){
                        let _=peer.deliver.try_send(json!({"type":"signal","from":id,"name":name,"signal":s}));
                    }
                }
            }
        }
    }
    if let Ok(mut directory) = app.calls.lock()
        && let Some(group) = directory.get_mut(&room)
    {
        group.remove(&id);
        for peer in group.values() {
            let _ = peer.deliver.try_send(json!({"type":"left","id":id}));
        }
        if group.is_empty() {
            directory.remove(&room);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_ice_configuration() {
        assert!(check_endpoint("turns:[::1]:5349?transport=tcp", true).is_ok());
        assert!(check_endpoint("stun:127.0.0.1:3478", false).is_ok());
        for url in [
            "turn:user@host",
            "turns:host?transport=udp",
            "turn:host:70000",
            "http://host",
            "turn:host/path",
        ] {
            assert!(check_endpoint(url, true).is_err());
        }
    }
}
