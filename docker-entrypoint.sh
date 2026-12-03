#!/bin/sh
# Runtime config injection — OAuth Client ID comes from an env var
# at container start, not baked into the image.
set -eu

cat > /usr/share/nginx/html/config.js <<EOF
window.FLYOVER_CONFIG = Object.freeze({
  googleClientId: "${GOOGLE_CLIENT_ID:-}"
});
EOF
