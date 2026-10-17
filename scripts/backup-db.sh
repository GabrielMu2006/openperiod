#!/usr/bin/env bash
# OpenPeriod 数据库每日备份（T4.3 / U1-B）。
# 只读 pg_dump（custom 格式），保留最近 14 份；恢复与演练步骤见 DEPLOY.md「备份与恢复」。
# 连接参数直接取 postgres 容器自身的 POSTGRES_USER/POSTGRES_DB 环境变量，
# 不解析、不落盘任何连接串或口令。
set -euo pipefail

BACKUP_DIR="${OPENPERIOD_BACKUP_DIR:-/opt/openperiod/backups}"
KEEP_COUNT="${OPENPERIOD_BACKUP_KEEP:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"
docker exec openperiod-postgres-1 sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > "$BACKUP_DIR/openperiod-$STAMP.dump"

# 只清理本脚本产物（openperiod-<时间戳>.dump），保留最近 KEEP_COUNT 份
ls -1t "$BACKUP_DIR"/openperiod-2*.dump 2>/dev/null | tail -n +"$((KEEP_COUNT + 1))" | xargs -r rm -f
echo "backup ok: openperiod-$STAMP.dump"
