import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getFirebaseInventory, saveFirebaseInventory, ImportLogRecord } from '@/lib/firebase-service';
import { getUserRoleProfile } from '@/lib/roles';

export async function GET() {
  try {
    const data = await getFirebaseInventory();
    return NextResponse.json({
      success: true,
      importLogs: data.importLogs || [],
      fromFirebase: data.fromFirebase,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ success: false, message: msg }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const cookieStore = await cookies();
    const userCookie = cookieStore.get('rodsync_user')?.value;
    const email = userCookie ? decodeURIComponent(userCookie) : '';
    const profile = getUserRoleProfile(email);

    if (!profile.canBulkImport) {
      return NextResponse.json({
        success: false,
        message: 'Permission denied: Only administrators can record bulk import logs.'
      }, { status: 403 });
    }

    const body = await req.json();
    const logEntry: ImportLogRecord = {
      id: body.id || `imp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Number(body.timestamp) || Date.now(),
      type: body.type === 'rail' ? 'rail' : 'rod',
      fileName: body.fileName ? String(body.fileName) : undefined,
      addedCount: Number(body.addedCount) || 0,
      mergedCount: Number(body.mergedCount) || 0,
      totalEntries: Number(body.totalEntries) || ((Number(body.addedCount) || 0) + (Number(body.mergedCount) || 0)),
      totalPieces: Number(body.totalPieces) || 0,
      importedBy: String(body.importedBy || profile.displayName || 'Admin'),
      importedByEmail: String(body.importedByEmail || profile.email || ''),
      details: Array.isArray(body.details) ? body.details.slice(0, 500) : undefined,
    };

    const inv = await getFirebaseInventory();
    const updatedLogs = [logEntry, ...(inv.importLogs || [])];
    const saveRes = await saveFirebaseInventory({ importLogs: updatedLogs });

    return NextResponse.json({
      success: true,
      importLog: logEntry,
      importLogs: updatedLogs,
      syncedToFirebase: saveRes.syncedToFirebase,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ success: false, message: msg }, { status: 500 });
  }
}
