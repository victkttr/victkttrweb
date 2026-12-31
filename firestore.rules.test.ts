import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

test('firestore.rules enforces default-deny, verified admin email, and Dirty Dozen invariants', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

  // 1. Default deny catch-all
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);

  // 2. Email verification required for admin email check (prevents email spoofing)
  assert.match(rules, /request\.auth\.token\.email_verified == true/);

  // 3. Admins collection blocks all client writes (prevents self-assigned role escalation)
  assert.match(rules, /match \/admins\/\{adminId\}[\s\S]*allow list, write: if false;/);

  // 4. Public gallery list enforces visibility == 'published' on resource.data
  assert.match(rules, /allow list: if resource\.data\.visibility == 'published' \|\| isAdmin\(\);/);

  // 5. Strict key allowlists (hasAll + hasOnly + affectedKeys().hasOnly) prevent shadow updates
  assert.match(rules, /data\.keys\(\)\.hasAll\(/);
  assert.match(rules, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rules, /incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(/);

  // 6. Immutable ownerId & createdAt, server timestamps enforced via request.time
  assert.match(rules, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
  assert.match(rules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);

  // 7. All blueprint collections have explicit match blocks
  for (const collectionPath of Object.keys(blueprint.firestore)) {
    const baseCollection = collectionPath.split('/')[1];
    assert.ok(
      rules.includes(`match /${baseCollection}/`),
      `Missing match block for blueprint collection: ${baseCollection}`
    );
  }

  // 8. GalleryItem rules enforce photo and pinterest_pin origins
  assert.match(rules, /data\.type in \['photo', 'pinterest_pin'\]/);
  assert.match(rules, /isValidString\(data\.pinterestPinId, 0, 64\)/);
});
