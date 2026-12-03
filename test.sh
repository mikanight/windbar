#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

run_test() {
    echo "== $1 =="
    gjs -m "$1"
}

echo '== parser self-test =='
gjs -m parser.js --self-test

run_test parser-test.js
run_test mask-test.js
run_test sources-test.js
run_test cli-test.js
run_test ui-model-test.js

if command -v windscribe-cli >/dev/null 2>&1; then
    echo '== live CLI smoke test =='
    gjs -m test-live.js
else
    echo 'windscribe-cli not found, skipping live test'
fi

echo '== schema =='
glib-compile-schemas --strict --dry-run schemas

echo 'ALL TESTS PASSED'
