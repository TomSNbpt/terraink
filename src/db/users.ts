import { db } from "./index.ts";
import { users } from "./schema.ts";

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string | null,
) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email: email || `${uid}@firebase.local`,
        displayName: displayName ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: email || `${uid}@firebase.local`,
          displayName: displayName ?? null,
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error("[db/users] Failed to upsert user:", error);
    throw new Error("Unable to synchronize user profile.");
  }
}
