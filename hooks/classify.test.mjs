import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, nudgeMessage } from './classify.mjs';

test('classify: Java, Kotlin and Rust test files count as tests', () => {
  for (const path of ['/p/src/test/java/FooTest.java', '/p/src/FooTests.kt', '/p/tests/api.rs', '/p/web/login.cy.ts']) {
    const { sourcePaths, testEdited } = classify([{ path, trivial: false }]);
    assert.equal(sourcePaths.size, 0, path);
    assert.equal(testEdited, true, path);
  }
});

test('nudgeMessage: Foo.java plus FooTest.java does not nudge', () => {
  assert.equal(nudgeMessage([
    { path: '/p/src/main/java/Foo.java', trivial: false },
    { path: '/p/src/test/java/FooTest.java', trivial: false },
  ]), null);
});

test('nudgeMessage: Foo.java alone still nudges', () => {
  assert.match(nudgeMessage([{ path: '/p/src/main/java/Foo.java', trivial: false }]), /1 source file\(s\) changed/);
});

test('nudgeMessage: src/lib.rs alone still nudges', () => {
  assert.match(nudgeMessage([{ path: '/p/src/lib.rs', trivial: false }]), /1 source file\(s\) changed/);
});
