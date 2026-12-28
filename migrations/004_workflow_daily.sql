-- Additive migration; run only in disposable/protected staging before production approval.
CREATE TABLE IF NOT EXISTS workflow_daily_reports (
 owner_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 report_day DATE NOT NULL,
 captured_epoch BIGINT NOT NULL,
 digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 payload TEXT NOT NULL,
 received_epoch BIGINT NOT NULL,
 PRIMARY KEY(owner_id,report_day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
