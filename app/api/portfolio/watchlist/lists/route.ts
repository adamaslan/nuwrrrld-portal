import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { getSavedLists } from "@/lib/watchlist-store";

// Auth: Clerk session (edge matcher in proxy.ts covers /api/portfolio/watchlist(.*)).
export async function GET() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  try {
    return NextResponse.json(await getSavedLists(userId));
  } catch (err) {
    console.error("Saved lists read failed", err);
    return NextResponse.json({ error: "watchlist unavailable" }, { status: 503 });
  }
}
