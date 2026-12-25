CREATE TABLE IF NOT EXISTS log_events
(
    event_id      UUID,
    deployment_id String,
    log           String,
    timestamp     DateTime DEFAULT now(),
    seq           UInt64 DEFAULT 0
)
ENGINE = MergeTree()
ORDER BY (deployment_id, timestamp, seq, event_id);
