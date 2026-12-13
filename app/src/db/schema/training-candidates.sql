-- Applied idempotently by ensureTrainingCandidateSchema(). Photos remain private in PostgreSQL.
CREATE OR REPLACE FUNCTION training_candidate_label(style text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE style WHEN 'tee' THEN 'tee' WHEN 'sweater' THEN 'sweater'
    WHEN 'towel' THEN 'face_towel' WHEN 'jacket' THEN 'light_jacket'
    WHEN 'long_sleeve' THEN 'long_sleeve' WHEN 'pants' THEN 'other' WHEN 'tank' THEN 'other'
    ELSE NULL END
$$;
CREATE TABLE IF NOT EXISTS training_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  garment_id uuid NOT NULL REFERENCES garments(id) ON DELETE CASCADE,
  submitted_by integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consent_version text NOT NULL,
  consented_at timestamptz NOT NULL DEFAULT now(),
  user_style text NOT NULL,
  training_label text CHECK (training_label IN ('sweater','tee','face_towel','light_jacket','long_sleeve','other')),
  model_label text CHECK (model_label IN ('sweater','tee','face_towel','light_jacket','long_sleeve','other')),
  model_score double precision CHECK (model_score >= 0 AND model_score <= 1),
  model_version text,
  image bytea NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 524288),
  image_bytes integer GENERATED ALWAYS AS (octet_length(image)) STORED,
  image_sha256 text NOT NULL CHECK (image_sha256 ~ '^[a-f0-9]{64}$'),
  original_sha256 text NOT NULL CHECK (original_sha256 ~ '^[a-f0-9]{64}$'),
  perceptual_hash text NOT NULL CHECK (perceptual_hash ~ '^[a-f0-9]{16}$'),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 512),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 512),
  scanner_version text NOT NULL,
  scanned_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  revision integer NOT NULL DEFAULT 1,
  reviewed_by integer REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submitted_by, garment_id, image_sha256),
  CHECK ((model_label IS NULL) = (model_score IS NULL)),
  CHECK (status <> 'approved' OR training_label IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS training_candidates_owner_idx ON training_candidates (submitted_by, created_at DESC);
CREATE INDEX IF NOT EXISTS training_candidates_status_idx ON training_candidates (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS training_candidates_approved_image_idx ON training_candidates (image_sha256) WHERE status = 'approved';
CREATE OR REPLACE FUNCTION sync_training_candidate_labels() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.style IS DISTINCT FROM OLD.style THEN
    UPDATE training_candidates SET user_style = NEW.style,
      training_label = training_candidate_label(NEW.style), status = 'pending',
      revision = revision + 1, reviewed_by = NULL, reviewed_at = NULL,
      review_note = '衣物樣式已修改，需重新審核', updated_at = now()
    WHERE garment_id = NEW.id;
  END IF;
  RETURN NEW;
END
$$;
CREATE OR REPLACE TRIGGER garments_training_label_changed AFTER UPDATE OF style ON garments
FOR EACH ROW EXECUTE FUNCTION sync_training_candidate_labels();
