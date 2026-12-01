#!/usr/bin/env bash
# The demo project for docs/demo/demo.tape: a tiny cart with one bug and one failing test.
set -euo pipefail
dir="${1:-/tmp/garuda-demo}"
rm -rf "$dir"
mkdir -p "$dir/src" "$dir/test"
cd "$dir"
cat > package.json <<'JSON'
{
  "name": "cart",
  "type": "module",
  "private": true,
  "scripts": { "test": "node --test" }
}
JSON
cat > src/cart.js <<'JS'
/** The total of a cart in pounds, after a percentage discount. */
export function total(items, discountPercent = 0) {
  const sum = items.reduce((s, item) => s + item.price * item.qty, 0);
  return sum - discountPercent;
}
JS
cat > test/cart.test.js <<'JS'
import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "../src/cart.js";

test("a cart with no discount", () => {
  assert.equal(total([{ price: 20, qty: 2 }]), 40);
});

test("a 10% discount", () => {
  assert.equal(total([{ price: 20, qty: 2 }], 10), 36);
});
JS
git init -q
git add -A
git -c user.name=demo -c user.email=demo@example.com commit -qm "A cart with a failing test"
