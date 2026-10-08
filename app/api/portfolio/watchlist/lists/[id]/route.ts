import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import { deleteSavedList } from "@/lib/watchlist-store";
import { allowedOriginsFromEnv, checkRequestOrigin } from "@/lib/watchlist-import";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const originError = checkRequestOrigin(req.headers, allowedOriginsFromEnv());
  if (originError) return NextResponse.json({ error: originError }, { status: 403 });

  const { id } = await params;
  if (!/^\d{1,15}$/.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  try {
    const removed = await deleteSavedList(userId, Number(id));
    return removed
      ? NextResponse.json({ removed: Number(id) })
      : NextResponse.json({ error: "not_found" }, { status: 404 });
  } catch (err) {
    console.error("Saved list delete failed", err);
    return NextResponse.json({ error: "watchlist unavailable" }, { status: 503 });
  }
}
