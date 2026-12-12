mod auth;
mod library;
mod rooms;
mod voice;

use anyhow::Result;
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use sqlx::{PgPool, postgres::PgPoolOptions};
use std::{
    env,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::{Semaphore, broadcast};
use tower_http::{cors::CorsLayer, services::ServeDir};

#[derive(Clone)]
struct App {
    db: PgPool,
    hashing: Arc<Semaphore>,
    budget: Arc<Mutex<(Instant, u32)>>,
    dummy: Arc<String>,
    events: broadcast::Sender<i64>,
    calls: voice::Calls,
    ice: Arc<voice::Ice>,
}

struct Error(StatusCode, &'static str);
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(serde_json::json!({"error":self.1}))).into_response()
    }
}
impl From<sqlx::Error> for Error {
    fn from(e: sqlx::Error) -> Self {
        if let sqlx::Error::Database(ref d) = e
            && d.is_unique_violation()
        {
            return Self(StatusCode::CONFLICT, "Already exists");
        }
        // Never log bind values, session keys or connection strings.
        eprintln!(
            "database operation failed ({:?})",
            std::mem::discriminant(&e)
        );
        Self(StatusCode::SERVICE_UNAVAILABLE, "Database unavailable")
    }
}
type Api<T> = std::result::Result<T, Error>;
fn bad(message: &'static str) -> Error {
    Error(StatusCode::BAD_REQUEST, message)
}
async fn health(State(app): State<App>) -> Api<&'static str> {
    sqlx::query("SELECT 1").execute(&app.db).await?;
    Ok("ready")
}

#[tokio::main]
async fn main() -> Result<()> {
    let url = env::var("DATABASE_URL")?;
    let db = PgPoolOptions::new()
        .max_connections(12)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&url)
        .await?;
    let mut tx = db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(40270104)")
        .execute(&mut *tx)
        .await?;
    sqlx::query("CREATE TABLE IF NOT EXISTS orbit4_migrations(version integer PRIMARY KEY)")
        .execute(&mut *tx)
        .await?;
    let versions: Vec<i32> =
        sqlx::query_scalar("SELECT version FROM orbit4_migrations ORDER BY version")
            .fetch_all(&mut *tx)
            .await?;
    let scripts = [
        include_str!("../../../migrations/0001-messaging.sql"),
        include_str!("../../../migrations/0002-library.sql"),
    ];
    anyhow::ensure!(
        versions.len() <= scripts.len() && versions.iter().copied().eq(1..=versions.len() as i32),
        "unsupported Orbit database version"
    );
    for (index, script) in scripts.iter().enumerate().skip(versions.len()) {
        sqlx::raw_sql(script).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO orbit4_migrations VALUES($1)")
            .bind(index as i32 + 1)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    let (events, _) = broadcast::channel(256);
    let mut listener = sqlx::postgres::PgListener::connect(&url).await?;
    listener.listen("orbit_room_updates").await?;
    let updates = events.clone();
    tokio::spawn(async move {
        loop {
            match listener.try_recv().await {
                Ok(Some(n)) => {
                    if let Ok(room) = n.payload().parse() {
                        let _ = updates.send(room);
                    }
                }
                Ok(None) => {
                    let _ = updates.send(0);
                }
                Err(_) => {
                    let _ = updates.send(0);
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
            }
        }
    });
    let app = App {
        db,
        hashing: Arc::new(Semaphore::new(4)),
        budget: Arc::new(Mutex::new((Instant::now(), 0))),
        dummy: Arc::new(auth::hash_password(&auth::token())?),
        events,
        calls: Default::default(),
        ice: Arc::new(voice::Ice::load()?),
    };
    let cors = CorsLayer::new()
        .allow_origin([
            HeaderValue::from_static("http://tauri.localhost"),
            HeaderValue::from_static("https://tauri.localhost"),
            HeaderValue::from_static("tauri://localhost"),
        ])
        .allow_methods([Method::GET, Method::POST, Method::DELETE])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);
    let router = Router::new()
        .route("/api/health", get(health))
        .route("/api/register", post(auth::register))
        .route("/api/login", post(auth::login))
        .route("/api/session", get(auth::me).delete(auth::logout))
        .route("/api/rooms", get(rooms::list).post(rooms::create))
        .route("/api/join", post(rooms::join))
        .route("/api/search", get(library::search))
        .route("/api/bookmarks", get(library::saved))
        .route(
            "/api/bookmarks/{room}/{seq}",
            post(library::save).delete(library::remove),
        )
        .route("/api/rooms/{id}/invite", post(rooms::invite))
        .route(
            "/api/rooms/{id}/messages",
            get(rooms::history).post(rooms::send),
        )
        .route("/api/rooms/{id}/live", get(rooms::live))
        .route("/api/rooms/{id}/call", get(voice::call))
        .layer(DefaultBodyLimit::max(32 * 1024))
        .layer(cors)
        .with_state(app)
        .fallback_service(ServeDir::new(
            env::var("ORBIT_WEB_DIR").unwrap_or_else(|_| "apps/web/dist".into()),
        ));
    let address: SocketAddr = env::var("ORBIT_BIND")
        .unwrap_or_else(|_| "127.0.0.1:7404".into())
        .parse()?;
    anyhow::ensure!(
        address.ip().is_loopback() || env::var("ORBIT_PRIVATE_PROXY").as_deref() == Ok("1"),
        "external bind requires a private TLS proxy and ORBIT_PRIVATE_PROXY=1"
    );
    let socket = tokio::net::TcpListener::bind(address).await?;
    println!("Orbit listening on {}", socket.local_addr()?);
    axum::serve(socket, router)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
