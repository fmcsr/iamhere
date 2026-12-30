#!/bin/sh
# Deneme dünyasını (09) bağlı Supabase projesine yazar: SQL'i şimdiye göre üretir ve hemen çalıştırır. Tekrar
# çalıştırılabilir: eski sahte kişiler ve her şeyleri silinip yeniden kurulur, mekânlar güncellenir.
#
#   supabase/demo/run.sh            üret ve projeye yaz
#   supabase/demo/run.sh --dry-run  üret, projede dene ve geri al (hiçbir şey kalmaz)
#
# Gereken: `supabase login` ve `supabase link` yapılmış olmalı; Node 22+.
set -eu

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

node --experimental-strip-types --no-warnings "$root/supabase/demo/build.mjs" > "$work/demo.sql"
if [ "${1:-}" = "--dry-run" ]; then
  # Dosya tek işlemde çalışır; sondaki hata her şeyi geri alır.
  printf '%s\n' "DO \$\$ BEGIN RAISE EXCEPTION 'DENEME: geri alındı'; END \$\$;" >> "$work/demo.sql"
fi
cd "$root" && supabase db query --linked -f "$work/demo.sql"
