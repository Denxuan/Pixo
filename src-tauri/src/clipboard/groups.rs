use super::{ClipboardError, Store, storage};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};

pub(super) fn initialize(conn: &Connection) -> Result<(), ClipboardError> {
    conn.execute_batch(
        "PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS clip_groups(
        id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        color INTEGER NOT NULL,protected INTEGER NOT NULL, position INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS clip_members(
        group_id INTEGER NOT NULL REFERENCES clip_groups(id) ON DELETE CASCADE,
        clip_id INTEGER NOT NULL REFERENCES clip_items(id) ON DELETE CASCADE,
        PRIMARY KEY(group_id,clip_id));
    CREATE INDEX IF NOT EXISTS member_clip ON clip_members(clip_id);",
    )
    .map_err(storage)
}

#[derive(Serialize)]
pub struct Group {
    id: i64,
    name: String,
    color: u8,
    protected: bool,
    items: Vec<i64>,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Change {
    Save {
        id: Option<i64>,
        name: String,
        color: u8,
        protected: bool,
    },
    Remove {
        id: i64,
    },
    Toggle {
        id: i64,
        clip: i64,
        add: bool,
    },
    Move {
        id: i64,
        delta: i8,
    },
}

impl Store {
    pub fn groups(&self) -> Result<Vec<Group>, ClipboardError> {
        let mut query = self
            .conn
            .prepare("SELECT id,name,color,protected FROM clip_groups ORDER BY position,id")
            .map_err(storage)?;
        let mut members = self
            .conn
            .prepare("SELECT clip_id FROM clip_members WHERE group_id=?1 ORDER BY clip_id")
            .map_err(storage)?;
        let rows = query
            .query_map([], |row| {
                let id: i64 = row.get(0)?;
                let items = members
                    .query_map([id], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                Ok(Group {
                    id,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    protected: row.get(3)?,
                    items,
                })
            })
            .map_err(storage)?;
        rows.collect::<Result<_, _>>().map_err(storage)
    }

    pub fn change_group(&mut self, change: Change) -> Result<(), ClipboardError> {
        let invalid = || ClipboardError::new("invalid_input");
        let tx = self.conn.transaction().map_err(storage)?;
        match change {
            Change::Save {
                id,
                name,
                color,
                protected,
            } => {
                let name = name.trim();
                if name.is_empty() || name.chars().count() > 40 || color >= 6 {
                    return Err(invalid());
                }
                let changed=if let Some(id)=id{
                    tx.execute("UPDATE OR IGNORE clip_groups SET name=?1,color=?2,protected=?3 WHERE id=?4",params![name,color,protected,id])
                }else{
                    tx.execute("INSERT OR IGNORE INTO clip_groups(name,color,protected,position) SELECT ?1,?2,?3,coalesce(max(position),0)+1 FROM clip_groups HAVING count(*)<64",params![name,color,protected])
                }.map_err(storage)?;
                if changed == 0 {
                    return Err(invalid());
                }
            }
            Change::Remove { id } => {
                tx.execute("DELETE FROM clip_groups WHERE id=?1", [id])
                    .map_err(storage)?;
            }
            Change::Toggle { id, clip, add } => {
                let sql = if add {
                    "INSERT OR IGNORE INTO clip_members(group_id,clip_id) VALUES(?1,?2)"
                } else {
                    "DELETE FROM clip_members WHERE group_id=?1 AND clip_id=?2"
                };
                tx.execute(sql, [id, clip]).map_err(storage)?;
            }
            Change::Move { id, delta } => {
                if !matches!(delta, -1 | 1) {
                    return Err(invalid());
                }
                let mut ids = tx
                    .prepare("SELECT id FROM clip_groups ORDER BY position,id")
                    .map_err(storage)?
                    .query_map([], |r| r.get::<_, i64>(0))
                    .map_err(storage)?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(storage)?;
                let from = ids.iter().position(|v| *v == id).ok_or_else(invalid)?;
                let to = from
                    .checked_add_signed(delta as isize)
                    .filter(|i| *i < ids.len())
                    .ok_or_else(invalid)?;
                ids.swap(from, to);
                for (i, key) in ids.iter().enumerate() {
                    tx.execute(
                        "UPDATE clip_groups SET position=?1 WHERE id=?2",
                        params![i as i64, key],
                    )
                    .map_err(storage)?;
                }
            }
        }
        tx.commit().map_err(storage)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protected_members_survive_pruning_but_explicit_delete_unlinks() {
        let mut store = Store::open(std::path::Path::new(":memory:")).unwrap();
        store.conn.execute("INSERT INTO clip_items(id,kind,content_hash,text,size_bytes,created_at,last_copied_at,copy_count,pinned) VALUES(1,'text','a','one',3,0,0,1,0)",[]).unwrap();
        for id in [1, 2] {
            store
                .change_group(Change::Save {
                    id: None,
                    name: id.to_string(),
                    color: 0,
                    protected: id == 1,
                })
                .unwrap();
            store
                .change_group(Change::Toggle {
                    id,
                    clip: 1,
                    add: true,
                })
                .unwrap();
        }
        store
            .change_group(Change::Move { id: 2, delta: -1 })
            .unwrap();
        assert_eq!(store.groups().unwrap()[0].id, 2);
        assert_eq!(
            store
                .list(Some("group:1 one"), None, false, None, 10)
                .unwrap()
                .items
                .len(),
            1
        );
        assert_eq!(
            store
                .prune_plan(&Default::default(), i64::MAX)
                .unwrap()
                .count,
            0
        );
        store.change_group(Change::Remove { id: 1 }).unwrap();
        assert_eq!(
            store
                .prune_plan(&Default::default(), i64::MAX)
                .unwrap()
                .count,
            1
        );
        store.delete_ids(&[1]).unwrap();
        assert!(store.groups().unwrap()[0].items.is_empty());
    }
}
