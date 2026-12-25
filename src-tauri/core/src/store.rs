//! 즐겨찾기, 기록, 설정을 이 컴퓨터에만 저장한다(SQLite).

use crate::{
    error::Result,
    model::{Favorite, FolderViews, Settings, SidebarSectionId, ViewChange},
    paths,
};
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};
use std::{
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const VISIT_DAYS: i64 = 30;
const RECENT_DAYS: i64 = 90;
const RECENT_MAX: i64 = 1000;

/// 버전마다 한 번씩 차례로 실행한다. 이미 배포한 줄은 고치지 않고 뒤에 더한다.
const MIGRATIONS: &[&str] = &[
    "
    CREATE TABLE favorites (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path_key TEXT NOT NULL UNIQUE,
        path TEXT NOT NULL,
        label TEXT,
        is_dir INTEGER NOT NULL,
        position INTEGER NOT NULL
    );
    CREATE TABLE visits (path_key TEXT NOT NULL, path TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX visits_by_path ON visits (path_key, at);
    CREATE TABLE recent (path_key TEXT PRIMARY KEY, path TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE recent_hidden (path_key TEXT PRIMARY KEY, at INTEGER NOT NULL);
    CREATE TABLE recent_excluded (path_key TEXT PRIMARY KEY, path TEXT NOT NULL);
    CREATE TABLE folder_views (path_key TEXT PRIMARY KEY, view TEXT NOT NULL);
    CREATE TABLE move_targets (path_key TEXT PRIMARY KEY, path TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE windows (label TEXT PRIMARY KEY, state TEXT NOT NULL, position INTEGER NOT NULL);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
",
    // 비밀번호는 여기에 두지 않는다. Windows 자격 증명 관리자에 맡긴다.
    "
    CREATE TABLE connections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path_key TEXT NOT NULL UNIQUE,
        path TEXT NOT NULL,
        label TEXT,
        user TEXT,
        guest INTEGER NOT NULL,
        saved INTEGER NOT NULL,
        read_only INTEGER NOT NULL,
        position INTEGER NOT NULL
    );
",
    // 사용자가 실행해도 된다고 한 빌드 명령. `created`는 그 프로젝트 폴더를 만든 때다.
    "
    CREATE TABLE allowed_builds (
        path_key TEXT NOT NULL,
        path TEXT NOT NULL,
        created INTEGER NOT NULL,
        command TEXT NOT NULL,
        PRIMARY KEY (path_key, command)
    );
",
];

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

pub struct Store(Mutex<Connection>);

/// 해제한 즐겨찾기. 되돌릴 때 같은 자리에 넣는다.
#[derive(Debug, Clone, PartialEq)]
pub struct RemovedFavorite {
    pub path: PathBuf,
    pub label: Option<String>,
    pub is_dir: bool,
    pub position: i64,
}

/// 등록한 주소에 대해 적어 두는 것
#[derive(Debug, Clone, PartialEq)]
pub struct Registered {
    pub id: i64,
    pub path: PathBuf,
    pub label: Option<String>,
    pub user: Option<String>,
    pub guest: bool,
    /// 비밀번호를 맡겨 두었는지
    pub saved: bool,
    pub read_only: bool,
}

pub struct Visit {
    pub path: PathBuf,
    pub count: u32,
    pub last: i64,
}

/// 빈 이름은 없는 것으로 본다.
fn trimmed(label: &str) -> Option<&str> {
    Some(label.trim()).filter(|label| !label.is_empty())
}

fn is_broken(file: &Path) -> bool {
    use rusqlite::ErrorCode::{DatabaseCorrupt, NotADatabase};
    let check = |db: Connection| db.query_row("PRAGMA quick_check", [], |row| row.get::<_, String>(0));
    match Connection::open(file).and_then(check) {
        Ok(answer) => answer != "ok",
        Err(e) => matches!(e.sqlite_error_code(), Some(DatabaseCorrupt | NotADatabase)),
    }
}

impl Store {
    pub fn open(file: &Path) -> Result<Self> {
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        match Self::with(Connection::open(file)?) {
            // 앱이 켜지지 않는 것보다 새로 시작하는 편이 낫다. 깨진 파일은 옆에 남겨 둔다.
            Err(_) if is_broken(file) => {
                std::fs::rename(file, file.with_extension("broken.db"))?;
                for end in ["db-wal", "db-shm"] {
                    let _ = std::fs::remove_file(file.with_extension(end));
                }
                Self::with(Connection::open(file)?)
            }
            done => done,
        }
    }

    pub fn in_memory() -> Result<Self> {
        Self::with(Connection::open_in_memory()?)
    }

    fn with(mut db: Connection) -> Result<Self> {
        // 앱이 갑자기 꺼져도 파일이 깨지지 않게 한다.
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "NORMAL")?;
        db.busy_timeout(std::time::Duration::from_secs(3))?;
        let version: usize = db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? as usize;
        for (index, sql) in MIGRATIONS.iter().enumerate().skip(version) {
            let tx = db.transaction()?;
            tx.execute_batch(sql)?;
            tx.pragma_update(None, "user_version", index as i64 + 1)?;
            tx.commit()?;
        }
        let store = Self(Mutex::new(db));
        store.prune(now_ms())?;
        Ok(store)
    }

    /// 보관 기간이 지난 기록을 지운다.
    pub fn prune(&self, now: i64) -> Result<()> {
        let db = self.0.lock();
        db.execute("DELETE FROM visits WHERE at < ?1", [now - VISIT_DAYS * DAY_MS])?;
        db.execute("DELETE FROM recent WHERE at < ?1", [now - RECENT_DAYS * DAY_MS])?;
        db.execute("DELETE FROM recent_hidden WHERE at < ?1", [now - RECENT_DAYS * DAY_MS])?;
        db.execute(
            "DELETE FROM recent WHERE path_key NOT IN (SELECT path_key FROM recent ORDER BY at DESC LIMIT ?1)",
            [RECENT_MAX],
        )?;
        Ok(())
    }

    // ── 즐겨찾기 ──────────────────────────────────────────────

    pub fn favorites(&self) -> Result<Vec<Favorite>> {
        let db = self.0.lock();
        let mut query = db.prepare("SELECT id, path, label, is_dir FROM favorites ORDER BY position, id")?;
        let rows = query.query_map([], |r| {
            let path: String = r.get(1)?;
            let label: Option<String> = r.get(2)?;
            Ok(Favorite {
                id: r.get(0)?,
                name: label.clone().unwrap_or_else(|| paths::file_name(Path::new(&path))),
                renamed: label.is_some(),
                path,
                is_dir: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// 이미 있으면 아무것도 하지 않고 `false`를 돌려준다.
    pub fn add_favorite(&self, path: &Path, is_dir: bool, label: Option<&str>, at: Option<i64>) -> Result<bool> {
        let mut db = self.0.lock();
        let tx = db.transaction()?;
        let count: i64 = tx.query_row("SELECT COUNT(*) FROM favorites", [], |r| r.get(0))?;
        let position = at.unwrap_or(count).clamp(0, count);
        let known: bool =
            tx.query_row("SELECT EXISTS (SELECT 1 FROM favorites WHERE path_key = ?1)", [paths::key(path)], |r| {
                r.get(0)
            })?;
        if known {
            return Ok(false);
        }
        tx.execute("UPDATE favorites SET position = position + 1 WHERE position >= ?1", [position])?;
        tx.execute(
            "INSERT INTO favorites (path_key, path, label, is_dir, position) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![paths::key(path), paths::display(path), label, is_dir, position],
        )?;
        tx.commit()?;
        Ok(true)
    }

    pub fn remove_favorite(&self, id: i64) -> Result<Option<RemovedFavorite>> {
        let mut db = self.0.lock();
        let tx = db.transaction()?;
        let removed = tx
            .query_row("SELECT path, label, is_dir, position FROM favorites WHERE id = ?1", [id], |r| {
                Ok(RemovedFavorite {
                    path: PathBuf::from(r.get::<_, String>(0)?),
                    label: r.get(1)?,
                    is_dir: r.get(2)?,
                    position: r.get(3)?,
                })
            })
            .optional()?;
        if let Some(removed) = &removed {
            tx.execute("DELETE FROM favorites WHERE id = ?1", [id])?;
            tx.execute("UPDATE favorites SET position = position - 1 WHERE position > ?1", [removed.position])?;
        }
        tx.commit()?;
        Ok(removed)
    }

    pub fn favorite_id(&self, path: &Path) -> Result<Option<i64>> {
        let db = self.0.lock();
        Ok(db.query_row("SELECT id FROM favorites WHERE path_key = ?1", [paths::key(path)], |r| r.get(0)).optional()?)
    }

    /// 빈 이름을 넣으면 실제 이름으로 돌아간다.
    pub fn rename_favorite(&self, id: i64, label: &str) -> Result<()> {
        self.0.lock().execute("UPDATE favorites SET label = ?2 WHERE id = ?1", params![id, trimmed(label)])?;
        Ok(())
    }

    pub fn move_favorite(&self, id: i64, to: usize) -> Result<()> {
        self.reorder("favorites", id, to)
    }

    fn reorder(&self, table: &str, id: i64, to: usize) -> Result<()> {
        let mut db = self.0.lock();
        let tx = db.transaction()?;
        let mut ids: Vec<i64> = {
            let mut query = tx.prepare(&format!("SELECT id FROM {table} ORDER BY position, id"))?;
            let rows = query.query_map([], |r| r.get(0))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let Some(from) = ids.iter().position(|i| *i == id) else { return Ok(()) };
        ids.remove(from);
        ids.insert(to.min(ids.len()), id);
        for (position, id) in ids.iter().enumerate() {
            tx.execute(&format!("UPDATE {table} SET position = ?2 WHERE id = ?1"), params![id, position as i64])?;
        }
        tx.commit()?;
        Ok(())
    }

    /// 폴더가 옮겨졌거나 이름이 바뀌었을 때 가리키는 곳만 바꾼다. 안에 든 폴더도 함께 바뀐다.
    pub fn relocate(&self, from: &Path, to: &Path) -> Result<bool> {
        let mut db = self.0.lock();
        let tx = db.transaction()?;
        let rows: Vec<(i64, String)> = {
            let mut query = tx.prepare("SELECT id, path FROM favorites")?;
            let rows = query.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let mut changed = false;
        for (id, path) in rows {
            let path = PathBuf::from(path);
            if !paths::is_inside(&path, from) {
                continue;
            }
            let depth = from.components().count();
            let moved: PathBuf = to.components().chain(path.components().skip(depth)).collect();
            // 새 위치가 이미 등록되어 있으면 하나만 남긴다.
            let taken: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM favorites WHERE path_key = ?1 AND id <> ?2)",
                params![paths::key(&moved), id],
                |r| r.get(0),
            )?;
            if taken {
                tx.execute("DELETE FROM favorites WHERE id = ?1", [id])?;
            } else {
                tx.execute(
                    "UPDATE favorites SET path = ?2, path_key = ?3 WHERE id = ?1",
                    params![id, paths::display(&moved), paths::key(&moved)],
                )?;
            }
            changed = true;
        }
        tx.commit()?;
        Ok(changed)
    }

    // ── 연결한 주소 ───────────────────────────────────────────

    pub fn connections(&self) -> Result<Vec<Registered>> {
        let db = self.0.lock();
        let mut query =
            db.prepare("SELECT id, path, label, user, guest, saved, read_only FROM connections ORDER BY position, id")?;
        let rows = query.query_map([], |r| {
            Ok(Registered {
                id: r.get(0)?,
                path: PathBuf::from(r.get::<_, String>(1)?),
                label: r.get(2)?,
                user: r.get(3)?,
                guest: r.get(4)?,
                saved: r.get(5)?,
                read_only: r.get(6)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// 맨 아래에 더하고 번호를 돌려준다. `new`의 번호는 쓰지 않는다.
    pub fn add_connection(&self, new: &Registered) -> Result<i64> {
        let db = self.0.lock();
        db.execute(
            "INSERT INTO connections (path_key, path, label, user, guest, saved, read_only, position)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, (SELECT COALESCE(MAX(position), -1) + 1 FROM connections))",
            params![
                paths::key(&new.path),
                paths::display(&new.path),
                new.label.as_deref().and_then(trimmed),
                new.user,
                new.guest,
                new.saved,
                new.read_only
            ],
        )?;
        Ok(db.last_insert_rowid())
    }

    /// 차례만 두고 모두 새로 적는다.
    pub fn set_connection(&self, now: &Registered) -> Result<()> {
        self.0.lock().execute(
            "UPDATE connections SET path_key = ?2, path = ?3, label = ?4, user = ?5, guest = ?6, saved = ?7, read_only = ?8
             WHERE id = ?1",
            params![
                now.id,
                paths::key(&now.path),
                paths::display(&now.path),
                now.label.as_deref().and_then(trimmed),
                now.user,
                now.guest,
                now.saved,
                now.read_only
            ],
        )?;
        Ok(())
    }

    pub fn move_connection(&self, id: i64, to: usize) -> Result<()> {
        self.reorder("connections", id, to)
    }

    pub fn remove_connection(&self, id: i64) -> Result<()> {
        self.0.lock().execute("DELETE FROM connections WHERE id = ?1", [id])?;
        Ok(())
    }

    // ── 폴더 방문 ─────────────────────────────────────────────

    pub fn add_visit(&self, path: &Path, now: i64) -> Result<()> {
        self.0.lock().execute(
            "INSERT INTO visits (path_key, path, at) VALUES (?1, ?2, ?3)",
            params![paths::key(path), paths::display(path), now],
        )?;
        Ok(())
    }

    /// 30일 안에 연 폴더. 많이 연 순서, 같으면 최근에 연 순서.
    pub fn visits(&self, now: i64) -> Result<Vec<Visit>> {
        let db = self.0.lock();
        let mut query = db.prepare(
            "SELECT path, COUNT(*) AS n, MAX(at) AS last FROM visits WHERE at >= ?1
             GROUP BY path_key ORDER BY n DESC, last DESC LIMIT 200",
        )?;
        let rows = query.query_map([now - VISIT_DAYS * DAY_MS], |r| {
            Ok(Visit { path: PathBuf::from(r.get::<_, String>(0)?), count: r.get(1)?, last: r.get(2)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    // ── 최근 파일 ─────────────────────────────────────────────

    pub fn add_recent(&self, path: &Path, now: i64) -> Result<()> {
        if self.is_excluded(path)? {
            return Ok(());
        }
        self.0.lock().execute(
            "INSERT INTO recent (path_key, path, at) VALUES (?1, ?2, ?3)
             ON CONFLICT (path_key) DO UPDATE SET at = excluded.at, path = excluded.path",
            params![paths::key(path), paths::display(path), now],
        )?;
        Ok(())
    }

    pub fn recent(&self) -> Result<Vec<(PathBuf, i64)>> {
        let db = self.0.lock();
        let mut query = db.prepare("SELECT path, at FROM recent ORDER BY at DESC")?;
        let rows = query.query_map([], |r| Ok((PathBuf::from(r.get::<_, String>(0)?), r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// 목록에서만 뺀다. 그 뒤에 다시 쓴 파일은 다시 나타난다.
    pub fn hide_recent(&self, path: &Path, now: i64) -> Result<()> {
        self.0.lock().execute(
            "INSERT OR REPLACE INTO recent_hidden (path_key, at) VALUES (?1, ?2)",
            params![paths::key(path), now],
        )?;
        Ok(())
    }

    pub fn clear_recent(&self, now: i64) -> Result<()> {
        self.0.lock().execute("DELETE FROM recent", [])?;
        self.set("recent_cleared_at", &now.to_string())
    }

    /// (이 시각 이전은 모두 숨김, 파일마다 숨긴 시각)
    pub fn recent_hidden(&self) -> Result<(i64, std::collections::HashMap<String, i64>)> {
        let cleared = self.get("recent_cleared_at")?.and_then(|v| v.parse().ok()).unwrap_or(0);
        let db = self.0.lock();
        let mut query = db.prepare("SELECT path_key, at FROM recent_hidden")?;
        let rows = query.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok((cleared, rows.collect::<rusqlite::Result<_>>()?))
    }

    pub fn excluded(&self) -> Result<Vec<String>> {
        let db = self.0.lock();
        let mut query = db.prepare("SELECT path FROM recent_excluded ORDER BY path")?;
        let rows = query.query_map([], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn set_excluded(&self, path: &Path, excluded: bool) -> Result<()> {
        let db = self.0.lock();
        if excluded {
            db.execute(
                "INSERT OR IGNORE INTO recent_excluded (path_key, path) VALUES (?1, ?2)",
                params![paths::key(path), paths::display(path)],
            )?;
        } else {
            db.execute("DELETE FROM recent_excluded WHERE path_key = ?1", [paths::key(path)])?;
        }
        Ok(())
    }

    // ── 빌드 허락 ─────────────────────────────────────────────

    pub fn allow_build(&self, project: &Path, created: i64, command: &str) -> Result<()> {
        self.0.lock().execute(
            "INSERT OR REPLACE INTO allowed_builds (path_key, path, created, command) VALUES (?1, ?2, ?3, ?4)",
            params![paths::key(project), paths::display(project), created, command],
        )?;
        Ok(())
    }

    pub fn is_build_allowed(&self, project: &Path, created: i64, command: &str) -> Result<bool> {
        let db = self.0.lock();
        let mut query =
            db.prepare("SELECT 1 FROM allowed_builds WHERE path_key = ?1 AND created = ?2 AND command = ?3")?;
        Ok(query.exists(params![paths::key(project), created, command])?)
    }

    /// 빌드해도 된다고 한 프로젝트들의 경로
    pub fn allowed_builds(&self) -> Result<Vec<String>> {
        let db = self.0.lock();
        let mut query = db.prepare("SELECT MIN(path) FROM allowed_builds GROUP BY path_key ORDER BY 1")?;
        let rows = query.query_map([], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn forget_builds(&self) -> Result<()> {
        self.0.lock().execute("DELETE FROM allowed_builds", [])?;
        Ok(())
    }

    fn is_excluded(&self, path: &Path) -> Result<bool> {
        Ok(self.excluded()?.iter().any(|dir| paths::is_inside(path, Path::new(dir))))
    }

    // ── 최근에 옮긴 폴더 ───────────────────────────────────────

    pub fn add_move_target(&self, path: &Path, now: i64) -> Result<()> {
        let db = self.0.lock();
        db.execute(
            "INSERT OR REPLACE INTO move_targets (path_key, path, at) VALUES (?1, ?2, ?3)",
            params![paths::key(path), paths::display(path), now],
        )?;
        db.execute(
            "DELETE FROM move_targets WHERE path_key NOT IN (SELECT path_key FROM move_targets ORDER BY at DESC LIMIT 8)",
            [],
        )?;
        Ok(())
    }

    pub fn move_targets(&self) -> Result<Vec<PathBuf>> {
        let db = self.0.lock();
        let mut query = db.prepare("SELECT path FROM move_targets ORDER BY at DESC")?;
        let rows = query.query_map([], |r| Ok(PathBuf::from(r.get::<_, String>(0)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    // ── 보기 방식과 설정 ──────────────────────────────────────

    /// 예전 버전이 남긴 값을 읽지 못하면 그 폴더는 기본 보기로 돌아간다.
    pub fn folder_views(&self) -> Result<FolderViews> {
        let db = self.0.lock();
        let mut query = db.prepare("SELECT path_key, view FROM folder_views")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        let rows = rows.collect::<rusqlite::Result<Vec<_>>>()?;
        let default = read_settings(&db)?.default_view;
        let read = |text: &str| {
            let value: serde_json::Value = serde_json::from_str(text).ok()?;
            // 0.3까지는 바꾼 것이 하나여도 보기를 통째로 적었다.
            if value.get("sort").is_some() {
                return Some(ViewChange::between(&default, serde_json::from_value(value).ok()?));
            }
            serde_json::from_value(value).ok()
        };
        Ok(rows.into_iter().filter_map(|(key, view)| Some((key, read(&view)?))).collect())
    }

    /// 바꾼 것이 하나도 없으면 지워서 다시 위 폴더를 따르게 한다.
    pub fn set_folder_view(&self, path: &Path, view: &ViewChange) -> Result<()> {
        if *view == ViewChange::default() {
            self.0.lock().execute("DELETE FROM folder_views WHERE path_key = ?1", [paths::key(path)])?;
            return Ok(());
        }
        self.0.lock().execute(
            "INSERT OR REPLACE INTO folder_views (path_key, view) VALUES (?1, ?2)",
            params![paths::key(path), serde_json::to_string(view)?],
        )?;
        Ok(())
    }

    pub fn clear_folder_views(&self) -> Result<()> {
        self.0.lock().execute("DELETE FROM folder_views", [])?;
        Ok(())
    }

    pub fn settings(&self) -> Result<Settings> {
        read_settings(&self.0.lock())
    }

    pub fn set_settings(&self, settings: &Settings) -> Result<()> {
        write(&self.0.lock(), "settings", &serde_json::to_string(settings)?)
    }

    /// 저장된 설정에서 일부만 바꾼다. 읽고 쓰는 사이에 다른 것이 끼어들어 서로 덮어쓰지 않는다.
    pub fn change_settings(&self, change: impl FnOnce(&mut Settings)) -> Result<Settings> {
        let db = self.0.lock();
        let mut settings = read_settings(&db)?;
        change(&mut settings);
        write(&db, "settings", &serde_json::to_string(&settings)?)?;
        Ok(settings)
    }

    pub fn get(&self, key: &str) -> Result<Option<String>> {
        read(&self.0.lock(), key)
    }

    pub fn set(&self, key: &str, value: &str) -> Result<()> {
        write(&self.0.lock(), key, value)
    }

    // ── 열려 있던 창 ──────────────────────────────────────────

    pub fn windows(&self) -> Result<Vec<(String, serde_json::Value)>> {
        let db = self.0.lock();
        let mut query = db.prepare("SELECT label, state FROM windows ORDER BY position")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        let mut out = Vec::new();
        for row in rows {
            let (label, state) = row?;
            if let Ok(state) = serde_json::from_str(&state) {
                out.push((label, state));
            }
        }
        Ok(out)
    }

    /// 나중에 적은 창이 뒤로 간다. `windows()`의 맨 끝이 마지막에 쓰던 창이다.
    pub fn save_window(&self, label: &str, state: &serde_json::Value) -> Result<()> {
        self.0.lock().execute(
            "INSERT INTO windows (label, state, position)
             VALUES (?1, ?2, (SELECT COALESCE(MAX(position), 0) + 1 FROM windows))
             ON CONFLICT (label) DO UPDATE SET state = excluded.state, position = excluded.position",
            params![label, state.to_string()],
        )?;
        Ok(())
    }

    pub fn forget_window(&self, label: &str) -> Result<()> {
        self.0.lock().execute("DELETE FROM windows WHERE label = ?1", [label])?;
        Ok(())
    }

    pub fn forget_windows(&self) -> Result<()> {
        self.0.lock().execute("DELETE FROM windows", [])?;
        Ok(())
    }
}

fn read(db: &Connection, key: &str) -> Result<Option<String>> {
    Ok(db.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional()?)
}

fn write(db: &Connection, key: &str, value: &str) -> Result<()> {
    db.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)", params![key, value])?;
    Ok(())
}

fn read_settings(db: &Connection) -> Result<Settings> {
    let mut settings: Settings = read(db, "settings")?.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    // 예전 버전에서 저장한 설정에는 ‘연결’ 구역이 없다. 즐겨찾기 바로 아래에 둔다.
    let has = |id| settings.sidebar.iter().position(|section| section.id == id);
    if has(SidebarSectionId::Connections).is_none() {
        let at = has(SidebarSectionId::Favorites).map_or(0, |favorites| favorites + 1);
        settings.sidebar.insert(at, SidebarSectionId::Connections.into());
    }
    Ok(settings)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{FolderView, Order, SortKey, ViewMode};

    fn dir(name: &str) -> PathBuf {
        if cfg!(windows) {
            Path::new(r"C:\t").join(name)
        } else {
            Path::new("/t").join(name)
        }
    }

    fn names(store: &Store) -> Vec<String> {
        store.favorites().unwrap().into_iter().map(|f| f.name).collect()
    }

    #[test]
    fn favorites_keep_order_and_labels_after_reopening() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("data.db");
        {
            let store = Store::open(&file).unwrap();
            for name in ["가", "나", "다"] {
                assert!(store.add_favorite(&dir(name), true, None, None).unwrap());
            }
            let favorites = store.favorites().unwrap();
            store.rename_favorite(favorites[2].id, "셋째").unwrap();
            store.move_favorite(favorites[2].id, 0).unwrap();
        }
        let store = Store::open(&file).unwrap();
        assert_eq!(names(&store), ["셋째", "가", "나"]);
        assert_eq!(store.favorites().unwrap()[0].path, dir("다").to_string_lossy());
    }

    #[test]
    fn a_broken_file_is_set_aside_and_the_app_still_starts() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("explorer.db");
        std::fs::write(&file, "데이터베이스가 아닌 내용".repeat(200)).unwrap();
        let store = Store::open(&file).unwrap();
        store.add_favorite(Path::new("/a"), true, None, None).unwrap();
        drop(store);
        assert_eq!(Store::open(&file).unwrap().favorites().unwrap().len(), 1);
        assert!(std::fs::read_to_string(dir.path().join("explorer.broken.db")).unwrap().starts_with("데이터베이스"));
    }

    #[test]
    fn changes_made_at_the_same_time_do_not_undo_each_other() {
        let store = Store::in_memory().unwrap();
        std::thread::scope(|scope| {
            scope.spawn(|| (0..=300).for_each(|n| drop(store.change_settings(|s| s.compact = n % 2 == 0).unwrap())));
            scope
                .spawn(|| (0..=300).for_each(|n| drop(store.change_settings(|s| s.show_hidden = n % 2 == 0).unwrap())));
        });
        let settings = store.settings().unwrap();
        assert!(settings.compact && settings.show_hidden);
    }

    #[test]
    fn the_same_folder_is_registered_once() {
        let store = Store::in_memory().unwrap();
        assert!(store.add_favorite(&dir("가"), true, None, None).unwrap());
        assert!(!store.add_favorite(&dir("가"), true, None, None).unwrap());
        assert_eq!(names(&store), ["가"]);
    }

    #[test]
    fn a_removed_favorite_returns_to_its_place() {
        let store = Store::in_memory().unwrap();
        for name in ["가", "나", "다"] {
            store.add_favorite(&dir(name), true, None, None).unwrap();
        }
        let id = store.favorites().unwrap()[1].id;
        let removed = store.remove_favorite(id).unwrap().unwrap();
        assert_eq!(names(&store), ["가", "다"]);
        store.add_favorite(&removed.path, removed.is_dir, removed.label.as_deref(), Some(removed.position)).unwrap();
        assert_eq!(names(&store), ["가", "나", "다"]);
    }

    #[test]
    fn favorites_follow_a_moved_parent() {
        let store = Store::in_memory().unwrap();
        store.add_favorite(&dir("a").join("b"), true, None, None).unwrap();
        store.add_favorite(&dir("ab"), true, None, None).unwrap();
        assert!(store.relocate(&dir("a"), &dir("z")).unwrap());
        let paths: Vec<_> = store.favorites().unwrap().into_iter().map(|f| PathBuf::from(f.path)).collect();
        assert_eq!(paths, [dir("z").join("b"), dir("ab")]);
    }

    #[test]
    fn old_history_is_dropped() {
        let store = Store::in_memory().unwrap();
        let now = now_ms();
        store.add_visit(&dir("old"), now - 31 * DAY_MS).unwrap();
        store.add_visit(&dir("new"), now).unwrap();
        store.add_recent(&dir("old.txt"), now - 91 * DAY_MS).unwrap();
        store.add_recent(&dir("new.txt"), now).unwrap();
        store.prune(now).unwrap();
        assert_eq!(store.visits(now).unwrap().len(), 1);
        assert_eq!(store.recent().unwrap().len(), 1);
    }

    #[test]
    fn excluded_folders_are_not_recorded() {
        let store = Store::in_memory().unwrap();
        store.set_excluded(&dir("비밀"), true).unwrap();
        store.add_recent(&dir("비밀").join("a.txt"), now_ms()).unwrap();
        store.add_recent(&dir("비밀아님").join("a.txt"), now_ms()).unwrap();
        assert_eq!(store.recent().unwrap().len(), 1);
    }

    #[test]
    fn a_build_is_allowed_for_one_project_and_one_command() {
        let store = Store::in_memory().unwrap();
        let (app, other) = (dir("앱"), dir("다른 앱"));
        let allowed = |path: &Path, created, command| store.is_build_allowed(path, created, command).unwrap();
        store.allow_build(&app, 7, "gradlew assembleDebug").unwrap();
        store.allow_build(&app, 7, "gradlew bundleRelease").unwrap();
        assert!(allowed(&app, 7, "gradlew assembleDebug"));
        assert!(!allowed(&app, 7, "gradlew assembleRelease"));
        assert!(!allowed(&other, 7, "gradlew assembleDebug"));
        // 같은 자리에 새로 받은 다른 프로젝트
        assert!(!allowed(&app, 8, "gradlew assembleDebug"));
        assert_eq!(store.allowed_builds().unwrap(), [app.to_string_lossy()]);
        store.forget_builds().unwrap();
        assert!(!allowed(&app, 7, "gradlew assembleDebug"));
        assert!(store.allowed_builds().unwrap().is_empty());
    }

    #[test]
    fn unreadable_saved_views_fall_back_to_the_default() {
        let store = Store::in_memory().unwrap();
        store.0.lock().execute("INSERT INTO folder_views VALUES (?1, '{oops')", [paths::key(&dir("가"))]).unwrap();
        assert!(store.folder_views().unwrap().is_empty());
        store.set("settings", r#"{"showHidden":true}"#).unwrap();
        assert!(store.settings().unwrap().show_hidden);
        assert!(store.settings().unwrap().show_extensions);
    }

    #[test]
    fn a_folder_remembers_only_what_was_changed_in_it() {
        let store = Store::in_memory().unwrap();
        let tree = ViewChange { mode: Some(ViewMode::Tree), ..ViewChange::default() };
        store.set_folder_view(&dir("가"), &tree).unwrap();
        // 0.3에서는 정렬만 바꿔도 보기를 통째로 적어 두었다.
        let mut whole = FolderView { sort: SortKey::Size, descending: true, ..FolderView::default() };
        let old = |name: &str, view: &FolderView| {
            let row = [paths::key(&dir(name)), serde_json::to_string(view).unwrap()];
            store.0.lock().execute("INSERT INTO folder_views VALUES (?1, ?2)", row).unwrap();
        };
        old("나", &whole);
        whole.columns[0].width = 200;
        old("다", &FolderView { mode: ViewMode::Large, ..whole.clone() });

        let views = store.folder_views().unwrap();
        let of = |name: &str| views[&paths::key(&dir(name))].clone();
        let order = Some(Order { sort: SortKey::Size, descending: true, group: None });
        assert_eq!(of("가"), tree);
        assert_eq!(of("나"), ViewChange { order: order.clone(), ..ViewChange::default() });
        assert_eq!(of("다"), ViewChange { mode: Some(ViewMode::Large), order, columns: Some(whole.columns) });

        // 바꾼 것을 모두 되돌리면 적어 둔 것도 없어진다.
        store.set_folder_view(&dir("가"), &ViewChange::default()).unwrap();
        assert!(!store.folder_views().unwrap().contains_key(&paths::key(&dir("가"))));
    }
}
