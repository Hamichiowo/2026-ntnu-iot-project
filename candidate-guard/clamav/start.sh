#!/bin/sh
set -eu
freshclam --config-file=/config/freshclam.conf --stdout
freshclam --config-file=/config/freshclam.conf --daemon --foreground --stdout &
exec clamd --config-file=/config/clamd.conf
