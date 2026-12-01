#!/usr/bin/env bash
# Builds a tiny synthetic git repository (three commits, three months) that contains the
# code patterns the scripts look for. Nothing in it comes from the studied product.
# Usage: bash make_demo_repo.sh <target-dir>
set -euo pipefail
T="${1:?target directory}"
rm -rf "$T"; mkdir -p "$T"; cd "$T"; git init -q .
git config user.name "demo"; git config user.email "demo@example.org"
commit() { git add -A; GIT_AUTHOR_DATE="$1T12:00:00" GIT_COMMITTER_DATE="$1T12:00:00" git commit -q -m "$2"; }

# --- month 1: the order is a list inside the table document; read, change, write back ---
cat > Orders.swift <<'SWIFT'
import Foundation
class Orders {
    func addItem(_ tableRef: Ref, _ item: [String: Any]) {
        tableRef.getDocument { snapshot, _ in
            var items = snapshot?.data()?["items"] as? [[String: Any]] ?? []
            items.append(item)
            tableRef.updateData(["items": items])
        }
    }
    func fetchTables(_ ref: Ref) {
        ref.getDocuments { _, _ in }
    }
}
SWIFT
commit 2025-01-15 "first version"

# --- month 2: one document per item, atomic increment; a bug fix in the message ---
cat > Orders.swift <<'SWIFT'
import Foundation
class Orders {
    func addItem(_ itemsRef: Ref, _ item: [String: Any], _ id: String) {
        itemsRef.document(id).setData(item)
    }
    func changeQuantity(_ itemRef: Ref, _ delta: Int) {
        itemRef.updateData(["quantity": FieldValue.increment(Int64(delta))])
    }
    func fetchTables(_ ref: Ref) {
        ref.getDocuments { _, _ in }
    }
    func listen(_ ref: Ref) {
        ref.addSnapshotListener { _, _ in }
    }
}
SWIFT
commit 2025-03-10 "fix lost items: one document per item"

# --- month 3: a lease in a transaction and a call to the server ---
cat >> Orders.swift <<'SWIFT'
class Locks {
    func createLock(_ db: DB, _ ref: Ref) {
        db.runTransaction({ transaction, _ in
            let snapshot = try? transaction.getDocument(ref)
            if snapshot?.exists != true { transaction.setData(["expiry": "later"], forDocument: ref) }
            return nil
        }) { _, _ in }
    }
    func closeSale(_ url: URL) {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
    }
}
SWIFT
commit 2025-06-20 "payment lease and server call"
echo "demo repository created in $T"
