// drying_notices: what the dryness detection tells the user (services/clothes/dryWatch.ts), shown on
// the overview after login. read_at NULL = unread; there is one login, so read state is shared.
import { requireSql, type Sql } from '../client';

export type NoticeKind = 'auto_start' | 'stage1' | 'stage2' | 'auto_end';

// One notice with what the overview shows: the clip, the garment (null: 未指定衣物), the record's
// state, and `at`, the moment it is about (the hang, the stage, the removal).
export type NoticeRow = {
  id: string; kind: NoticeKind; created_at: Date; read_at: Date | null; at: Date | null;
  session_id: string; clip_id: string; clip_name: string; garment_id: string | null; garment_name: string | null;
  ended_at: Date | null; outcome: 'dry' | 'early' | null;
};

export async function listNotices(unreadOnly: boolean, limit: number): Promise<NoticeRow[]> {
  return requireSql('detection')`
    SELECT n.id, n.kind, n.created_at, n.read_at,
      CASE n.kind WHEN 'auto_start' THEN s.started_at WHEN 'stage1' THEN s.stage1_at
        WHEN 'stage2' THEN s.stage2_at ELSE s.ended_at END AS at,
      n.session_id, n.clip_id, c.name AS clip_name, s.garment_id, g.name AS garment_name, s.ended_at, s.outcome
    FROM drying_notices n
    JOIN drying_sessions s ON s.id = n.session_id
    JOIN clips c ON c.id = n.clip_id
    LEFT JOIN garments g ON g.id = s.garment_id
    WHERE (NOT ${unreadOnly} OR n.read_at IS NULL) AND c.removed_at IS NULL
    ORDER BY n.created_at DESC, n.id DESC LIMIT ${limit}`;
}

// False when there is no such notice. Reading it again keeps the first read time.
export async function markNoticeRead(id: string): Promise<boolean> {
  const rows = await requireSql('detection')`
    UPDATE drying_notices SET read_at = COALESCE(read_at, now()) WHERE id = ${id}::uuid RETURNING id`;
  return rows.length > 0;
}

// How many were unread.
export async function markAllNoticesRead(): Promise<number> {
  const rows = await requireSql('detection')`UPDATE drying_notices SET read_at = now() WHERE read_at IS NULL RETURNING id`;
  return rows.length;
}

// Inside the detection's transaction. A second notice of the same kind for a session is ignored.
export async function insertNotice(tx: Sql, sessionId: string, clipId: string, kind: NoticeKind): Promise<boolean> {
  const rows = await tx`
    INSERT INTO drying_notices (session_id, clip_id, kind) VALUES (${sessionId}::uuid, ${clipId}::uuid, ${kind})
    ON CONFLICT (session_id, kind) DO NOTHING RETURNING id`;
  return rows.length > 0;
}
