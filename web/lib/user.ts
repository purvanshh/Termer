"use client";
// Auth is stubbed: every visitor is this recruiter, with admin rights so the admin pages and the
// challenge internals are reachable in the demo.
// TODO(auth): replace with Clerk (useUser from @clerk/nextjs) or Auth.js (useSession from next-auth),
// and have the backend omit Challenge.rootCause / referenceFix / hintLadder for non-admins.
export type User = { id: string; name: string; email: string; role: "recruiter" | "admin" };

const DEMO_USER: User = { id: "usr_demo", name: "Mara Lindgren", email: "mara@hiring.example", role: "admin" };

export function useUser(): User {
  return DEMO_USER;
}

export const isAdmin = (u: User) => u.role === "admin";
