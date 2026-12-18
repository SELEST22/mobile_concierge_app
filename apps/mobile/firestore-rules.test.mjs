
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDoc,
  setDoc,
  addDoc,
  collection,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";

const env = await initializeTestEnvironment({
  projectId: "selest-security",
  firestore: {
    host: "127.0.0.1",
    port: 8080,
    rules: readFileSync("../../firestore.rules", "utf8"),
  },
});

try {
  await env.clearFirestore();

  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();

    await setDoc(doc(db, "users/user-a"), {
      email: "a@example.com",
      name: "User A",
      role: "user",
      notifications_consent: false,
    });

    await setDoc(doc(db, "users/user-b"), {
      email: "b@example.com",
      name: "User B",
      role: "user",
      notifications_consent: false,
    });
  });

  const userA = env.authenticatedContext("user-a", {
    email: "a@example.com",
  }).firestore();

  const admin = env.authenticatedContext("admin-a", {
    email: "admin@example.com",
    admin: true,
  }).firestore();

  const unauth = env.unauthenticatedContext().firestore();

  // Seed an event owned by the test admin.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "events/test-event"), {
      eventName: "Test Event",
      adminId: "admin-a",
      createdAt: Timestamp.now(),
    });
  });

  const tests = [
    ["Unauthenticated profile read denied",
      () => assertFails(getDoc(doc(unauth, "users/user-a")))],

    ["Own profile read allowed",
      () => assertSucceeds(getDoc(doc(userA, "users/user-a")))],

    ["Other user's profile read denied",
      () => assertFails(getDoc(doc(userA, "users/user-b")))],

    ["Public admin profile creation denied",
      () => assertFails(setDoc(doc(userA, "users/new-admin"), {
        email: "a@example.com",
        name: "Attempted Admin",
        role: "admin",
        notifications_consent: false,
        createdAt: serverTimestamp(),
      }))],

    ["Own concierge request creation allowed",
      () => assertSucceeds(addDoc(collection(userA, "concierge_requests"), {
        userId: "user-a",
        category: "general",
        details: "Rules test",
        status: "open",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }))],

    ["Request for another user denied",
      () => assertFails(addDoc(collection(userA, "concierge_requests"), {
        userId: "user-b",
        category: "general",
        details: "Unauthorized",
        status: "open",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }))],

    ["Admin event creation allowed",
      () => assertSucceeds(setDoc(doc(admin, "events/admin-event"), {
        eventName: "Admin Event",
        date: "2026-12-18",
        location: "Toronto",
        description: "Test",
        adminId: "admin-a",
        createdAt: serverTimestamp(),
      }))],

    ["Ordinary user event creation denied",
      () => assertFails(setDoc(doc(userA, "events/user-event"), {
        eventName: "Unauthorized",
        date: "2026-12-18",
        location: "Toronto",
        description: "Test",
        adminId: "user-a",
        createdAt: serverTimestamp(),
      }))],

    ["Admin can create broadcast for owned event",
      () => assertSucceeds(addDoc(collection(admin, "broadcast_messages"), {
        title: "Test notice",
        message: "Security rules test",
        type: "general",
        eventId: "test-event",
        eventName: "Test Event",
        createdBy: "admin-a",
        createdByEmail: "admin@example.com",
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromDate(new Date("2027-01-01")),
        isActive: true,
      }))],

    ["Ordinary user cannot create broadcast",
      () => assertFails(addDoc(collection(userA, "broadcast_messages"), {
        title: "Unauthorized",
        message: "Test",
        type: "general",
        eventId: "test-event",
        eventName: "Test Event",
        createdBy: "user-a",
        createdByEmail: "a@example.com",
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromDate(new Date("2027-01-01")),
        isActive: true,
      }))],

    ["Unlisted collection access denied",
      () => assertFails(getDoc(doc(userA, "private_test/data")))],
  ];

  let passed = 0;

  for (const [name, run] of tests) {
    try {
      await run();
      console.log(`PASS: ${name}`);
      passed++;
    } catch (error) {
      console.log(`FAIL: ${name}`);
      console.log(error.message);
    }
  }

  console.log(`\nRESULT: ${passed}/${tests.length} passed.`);
} finally {
  await env.cleanup();
}
