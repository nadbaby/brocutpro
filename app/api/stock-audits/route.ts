import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  getFirebaseInventory,
  saveFirebaseInventory,
  StockAuditItem,
  StockAuditRecord,
} from '@/lib/firebase-service';
import { getUserRoleProfile } from '@/lib/roles';

async function getSessionProfile() {
  const cookieStore = await cookies();
  const userCookie = cookieStore.get('rodsync_user')?.value;
  const email = userCookie ? decodeURIComponent(userCookie) : '';
  return getUserRoleProfile(email);
}

export async function GET() {
  try {
    const data = await getFirebaseInventory();
    return NextResponse.json({
      success: true,
      stockAudits: data.stockAudits || [],
      fromFirebase: data.fromFirebase,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ success: false, message: msg }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const profile = await getSessionProfile();
    const body = await req.json();
    const action = String(body.action || '').trim();

    const inv = await getFirebaseInventory();
    const existingAudits: StockAuditRecord[] = Array.isArray(inv.stockAudits) ? [...inv.stockAudits] : [];

    // 1. CREATE AUDIT SESSION (when user selects products and downloads audit sheet)
    if (action === 'create') {
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        return NextResponse.json(
          { success: false, message: 'Please select at least one product to start an audit session.' },
          { status: 400 }
        );
      }

      const auditId = body.id ? String(body.id) : `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const items: StockAuditItem[] = rawItems.map((it: any) => {
        const sysStock = Number(it.systemStock) || 0;
        const actual = it.actualStock !== undefined && it.actualStock !== null && it.actualStock !== ''
          ? Number(it.actualStock)
          : null;
        return {
          productId: String(it.productId || ''),
          productType: it.productType === 'rail' ? 'rail' : 'rod',
          sku: String(it.sku || ''),
          name: String(it.name || 'Product'),
          brand: it.brand ? String(it.brand) : undefined,
          spec: String(it.spec || ''),
          lengthLabel: String(it.lengthLabel || ''),
          systemStock: sysStock,
          actualStock: actual,
          difference: actual !== null ? Number((actual - sysStock).toFixed(2)) : 0,
          remarks: it.remarks ? String(it.remarks) : '',
        };
      }).filter((it: StockAuditItem) => it.productId.length > 0);

      if (items.length === 0) {
        return NextResponse.json(
          { success: false, message: 'No valid product IDs were provided.' },
          { status: 400 }
        );
      }

      const allowedProductIds = Array.from(new Set(items.map(i => i.productId)));

      const newAudit: StockAuditRecord = {
        id: auditId,
        title: body.title ? String(body.title).trim() : `Stock Audit (${items.length} items)`,
        status: 'draft',
        auditorName: String(body.auditorName || profile.displayName || 'Operator'),
        auditorEmail: String(body.auditorEmail || profile.email || ''),
        createdAt: Date.now(),
        sheetFormat: body.sheetFormat === 'csv' ? 'csv' : 'xlsx',
        allowedProductIds,
        overallRemarks: body.overallRemarks ? String(body.overallRemarks) : '',
        items,
      };

      const updatedAudits = [newAudit, ...existingAudits];
      const saveRes = await saveFirebaseInventory({ stockAudits: updatedAudits });

      return NextResponse.json({
        success: true,
        audit: newAudit,
        stockAudits: updatedAudits,
        syncedToFirebase: saveRes.syncedToFirebase,
      });
    }

    // 2. SUBMIT AUDIT COUNTS FOR ADMIN REVIEW (does NOT modify inventory!)
    if (action === 'submit') {
      const auditId = String(body.auditId || '').trim();
      const idx = existingAudits.findIndex(a => a.id === auditId);
      if (idx === -1) {
        return NextResponse.json(
          { success: false, message: 'Audit session not found. Please download an audit sheet first.' },
          { status: 404 }
        );
      }

      const target = existingAudits[idx];
      if (target.status === 'approved') {
        return NextResponse.json(
          { success: false, message: 'This audit session has already been approved and locked.' },
          { status: 400 }
        );
      }

      const allowedSet = new Set(target.allowedProductIds || target.items.map(i => i.productId));
      const submittedItems = Array.isArray(body.items) ? body.items : [];
      const submittedMap = new Map<string, any>();
      const rejectedProductIds: string[] = [];

      submittedItems.forEach((sItem: any) => {
        const pid = String(sItem.productId || '').trim();
        if (!pid) return;
        if (!allowedSet.has(pid)) {
          rejectedProductIds.push(pid);
          return;
        }
        submittedMap.set(pid, sItem);
      });

      const updatedItems: StockAuditItem[] = target.items.map(origItem => {
        if (!allowedSet.has(origItem.productId)) return origItem;
        const incoming = submittedMap.get(origItem.productId);
        if (!incoming) return origItem;

        const hasActual = incoming.actualStock !== undefined && incoming.actualStock !== null && incoming.actualStock !== '';
        const actualVal = hasActual ? Math.max(0, Number(incoming.actualStock)) : origItem.actualStock;
        const safeActual = (actualVal !== null && Number.isFinite(actualVal)) ? actualVal : null;
        const diff = safeActual !== null ? Number((safeActual - origItem.systemStock).toFixed(2)) : 0;

        return {
          ...origItem,
          actualStock: safeActual,
          difference: diff,
          remarks: incoming.remarks !== undefined ? String(incoming.remarks) : (origItem.remarks || ''),
        };
      });

      const updatedAudit: StockAuditRecord = {
        ...target,
        status: 'pending_approval',
        submittedAt: Date.now(),
        submittedBy: String(body.auditorName || profile.displayName || target.auditorName || 'Operator'),
        submittedByEmail: String(profile.email || target.auditorEmail || ''),
        overallRemarks: body.overallRemarks !== undefined ? String(body.overallRemarks) : target.overallRemarks,
        items: updatedItems,
      };

      existingAudits[idx] = updatedAudit;
      const saveRes = await saveFirebaseInventory({ stockAudits: existingAudits });

      return NextResponse.json({
        success: true,
        audit: updatedAudit,
        stockAudits: existingAudits,
        rejectedProductIds,
        syncedToFirebase: saveRes.syncedToFirebase,
        message: 'Audit submitted for Admin review. Inventory has NOT been modified yet.',
      });
    }

    // 3. APPROVE AUDIT & UPDATE FIREBASE INVENTORY (Admin Only!)
    if (action === 'approve') {
      if (!profile.isAdmin) {
        return NextResponse.json(
          { success: false, message: 'Permission denied: Only administrators can approve audits and update inventory.' },
          { status: 403 }
        );
      }

      const auditId = String(body.auditId || '').trim();
      const idx = existingAudits.findIndex(a => a.id === auditId);
      if (idx === -1) {
        return NextResponse.json({ success: false, message: 'Audit session not found.' }, { status: 404 });
      }

      const target = existingAudits[idx];
      if (target.status === 'approved') {
        return NextResponse.json({ success: false, message: 'Audit session is already approved.' }, { status: 400 });
      }

      const allowedSet = new Set(target.allowedProductIds || []);
      const rods = Array.isArray(inv.rods) ? inv.rods.map(r => ({ ...r })) : [];
      let railStock = Array.isArray(inv.railStock) ? inv.railStock.map(r => ({ ...r })) : [];
      const nowMs = Date.now();
      const nowIso = new Date().toISOString();

      const approvedItems: StockAuditItem[] = target.items.map(item => {
        // Strict scope enforcement: only products in downloaded audit list can be updated
        if (!allowedSet.has(item.productId) || item.actualStock === null || item.actualStock === undefined) {
          return { ...item, approvedChange: 0 };
        }

        const newActual = Math.max(0, Number(item.actualStock));
        if (!Number.isFinite(newActual)) {
          return { ...item, approvedChange: 0 };
        }

        if (item.productType === 'rod') {
          const rIdx = rods.findIndex(r => String(r.id) === item.productId);
          if (rIdx !== -1) {
            const oldQty = Number(rods[rIdx].quantity) || 0;
            const change = Number((newActual - oldQty).toFixed(2));
            rods[rIdx].quantity = newActual;
            rods[rIdx].updatedAt = nowMs;
            return {
              ...item,
              oldStockAtApproval: oldQty,
              approvedChange: change,
            };
          }
        } else if (item.productType === 'rail') {
          const sIdx = railStock.findIndex(s => String(s.id) === item.productId);
          if (sIdx !== -1) {
            const oldQty = Number(railStock[sIdx].quantity) || 0;
            const change = Number((newActual - oldQty).toFixed(2));
            railStock[sIdx].quantity = newActual;
            railStock[sIdx].updatedAt = nowIso;
            return {
              ...item,
              oldStockAtApproval: oldQty,
              approvedChange: change,
            };
          }
        }

        return { ...item, approvedChange: 0 };
      });

      railStock = railStock.filter(s => (Number(s.quantity) || 0) > 0 && (Number(s.lengthMm) || 0) > 0);

      const approvedAudit: StockAuditRecord = {
        ...target,
        status: 'approved',
        approvedAt: nowMs,
        approvedBy: profile.displayName || 'Admin',
        approvedByEmail: profile.email || '',
        adminRemarks: body.adminRemarks ? String(body.adminRemarks) : '',
        items: approvedItems,
      };

      existingAudits[idx] = approvedAudit;
      const saveRes = await saveFirebaseInventory({
        rods,
        railStock,
        stockAudits: existingAudits,
      });

      return NextResponse.json({
        success: true,
        audit: approvedAudit,
        rods,
        railStock,
        stockAudits: existingAudits,
        syncedToFirebase: saveRes.syncedToFirebase,
        message: 'Audit approved and Firebase inventory updated!',
      });
    }

    // 4. REJECT AUDIT (Admin Only!)
    if (action === 'reject') {
      if (!profile.isAdmin) {
        return NextResponse.json(
          { success: false, message: 'Permission denied: Only administrators can reject audits.' },
          { status: 403 }
        );
      }

      const auditId = String(body.auditId || '').trim();
      const idx = existingAudits.findIndex(a => a.id === auditId);
      if (idx === -1) {
        return NextResponse.json({ success: false, message: 'Audit session not found.' }, { status: 404 });
      }

      const target = existingAudits[idx];
      if (target.status === 'approved') {
        return NextResponse.json({ success: false, message: 'Cannot reject an already approved audit.' }, { status: 400 });
      }

      existingAudits[idx] = {
        ...target,
        status: 'rejected',
        rejectedAt: Date.now(),
        rejectedBy: profile.displayName || 'Admin',
        rejectedByEmail: profile.email || '',
        adminRemarks: body.adminRemarks ? String(body.adminRemarks) : '',
      };

      const saveRes = await saveFirebaseInventory({ stockAudits: existingAudits });

      return NextResponse.json({
        success: true,
        audit: existingAudits[idx],
        stockAudits: existingAudits,
        syncedToFirebase: saveRes.syncedToFirebase,
        message: 'Audit rejected. Inventory remains unchanged.',
      });
    }

    return NextResponse.json({ success: false, message: 'Invalid audit action' }, { status: 400 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ success: false, message: msg }, { status: 500 });
  }
}

