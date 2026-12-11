'use client';

import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import type { UserRoleProfile } from '@/lib/roles';
import type {
  RodRecord,
  GuidedRailStockRecord,
  StockAuditItem,
  StockAuditRecord,
} from '@/lib/firebase-service';

interface AuditStockModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: UserRoleProfile | null;
  rods: RodRecord[];
  railStock: GuidedRailStockRecord[];
  onInventoryUpdated?: (rods: RodRecord[], railStock: GuidedRailStockRecord[]) => void;
  onAuditsCountChange?: (pendingCount: number) => void;
}

interface SelectableProduct {
  productId: string;
  productType: 'rod' | 'rail';
  sku: string;
  name: string;
  brand: string;
  spec: string;
  sizeKey: string;
  lengthIn: number;
  lengthMm: number;
  lengthLabel: string;
  systemStock: number;
}

export default function AuditStockModal({
  isOpen,
  onClose,
  userProfile,
  rods,
  railStock,
  onInventoryUpdated,
  onAuditsCountChange,
}: AuditStockModalProps) {
  const [activeTab, setActiveTab] = useState<'create' | 'count' | 'history'>('create');
  const [audits, setAudits] = useState<StockAuditRecord[]>([]);
  const [loadingAudits, setLoadingAudits] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'warning' | 'error' | 'info'; text: string } | null>(null);

  // Tab 1: Product Selection State
  const [typeFilter, setTypeFilter] = useState<'all' | 'rod' | 'rail'>('all');
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [sizeFilter, setSizeFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [auditTitle, setAuditTitle] = useState('');
  const [auditorName, setAuditorName] = useState('');

  // Tab 2: Active Audit Counting State
  const [activeAuditId, setActiveAuditId] = useState<string>('');
  const [editingItems, setEditingItems] = useState<StockAuditItem[]>([]);
  const [overallRemarks, setOverallRemarks] = useState('');

  // Tab 3: Review & History State
  const [historyFilter, setHistoryFilter] = useState<'all' | 'pending_approval' | 'approved' | 'rejected' | 'draft'>('all');
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);
  const [onlyDiscrepancies, setOnlyDiscrepancies] = useState(false);
  const [adminRemarks, setAdminRemarks] = useState('');

  const isAdmin = Boolean(userProfile?.isAdmin);

  useEffect(() => {
    if (userProfile?.displayName && !auditorName) {
      setAuditorName(userProfile.displayName);
    }
  }, [userProfile, auditorName]);

  const fetchAudits = async () => {
    setLoadingAudits(true);
    try {
      const res = await fetch('/api/stock-audits');
      const data = await res.json();
      if (data?.success && Array.isArray(data.stockAudits)) {
        setAudits(data.stockAudits);
        const pending = data.stockAudits.filter((a: StockAuditRecord) => a.status === 'pending_approval').length;
        onAuditsCountChange?.(pending);
      }
    } catch {
      // ignore network errors silently
    } finally {
      setLoadingAudits(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchAudits();
      setBanner(null);
    }
  }, [isOpen]);

  // Build unified selectable product catalog from live rods & railStock
  const allProducts: SelectableProduct[] = useMemo(() => {
    const list: SelectableProduct[] = [];
    (rods || []).forEach(r => {
      if (!r.id) return;
      const lenIn = Number(r.lengthIn) || Number(r.lengthFt) || 0;
      const diaLabel = `Ø ${r.diameterMm || '—'} mm`;
      list.push({
        productId: String(r.id),
        productType: 'rod',
        sku: String(r.sku || `ROD-${r.diameterMm || 0}MM-${Math.round(lenIn)}IN`),
        name: String(r.name || r.category || 'Chrome Rod'),
        brand: String(r.category || r.name || 'Chrome Rod'),
        spec: diaLabel,
        sizeKey: diaLabel,
        lengthIn: lenIn,
        lengthMm: Number((lenIn * 25.4).toFixed(1)),
        lengthLabel: `${Number(lenIn.toFixed(2))} In`,
        systemStock: Number(r.quantity) || 0,
      });
    });
    (railStock || []).forEach(s => {
      if (!s.id) return;
      const lenMm = Number(s.lengthMm) || 0;
      const modelLabel = String(s.modelName || 'Rail').trim().toUpperCase();
      list.push({
        productId: String(s.id),
        productType: 'rail',
        sku: String(s.sku || `RAIL-${s.modelName}-${Math.round(lenMm)}MM`),
        name: `Guided Rail ${s.modelName}`,
        brand: String(s.brand || s.category || 'HIWIN'),
        spec: `${s.modelName} (PCC ${s.pitchMm || 60} mm)`,
        sizeKey: modelLabel,
        lengthIn: Number((lenMm / 25.4).toFixed(2)),
        lengthMm: lenMm,
        lengthLabel: `${lenMm} mm`,
        systemStock: Number(s.quantity) || 0,
      });
    });
    return list;
  }, [rods, railStock]);

  const availableBrands = useMemo(() => {
    const set = new Set<string>();
    allProducts.forEach(p => {
      if (typeFilter !== 'all' && p.productType !== typeFilter) return;
      if (p.brand) set.add(p.brand);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allProducts, typeFilter]);

  const availableSizes = useMemo(() => {
    const set = new Set<string>();
    allProducts.forEach(p => {
      if (typeFilter !== 'all' && p.productType !== typeFilter) return;
      if (brandFilter !== 'all' && p.brand.toLowerCase() !== brandFilter.toLowerCase()) return;
      if (p.sizeKey) set.add(p.sizeKey);
    });
    return Array.from(set).sort((a, b) => {
      const numA = parseFloat(a.replace(/[^\d.]/g, ''));
      const numB = parseFloat(b.replace(/[^\d.]/g, ''));
      if (!isNaN(numA) && !isNaN(numB) && numA !== numB) return numA - numB;
      return a.localeCompare(b);
    });
  }, [allProducts, typeFilter, brandFilter]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return allProducts.filter(p => {
      if (typeFilter !== 'all' && p.productType !== typeFilter) return false;
      if (brandFilter !== 'all' && p.brand.toLowerCase() !== brandFilter.toLowerCase()) return false;
      if (sizeFilter !== 'all' && p.sizeKey.toLowerCase() !== sizeFilter.toLowerCase()) return false;

      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.spec.toLowerCase().includes(q) ||
        p.lengthLabel.toLowerCase().includes(q)
      );
    });
  }, [allProducts, typeFilter, brandFilter, sizeFilter, searchQuery]);

  const activeAudit = useMemo(
    () => audits.find(a => a.id === activeAuditId) || null,
    [audits, activeAuditId]
  );

  // Sync editingItems when switching activeAuditId
  const loadAuditIntoEditor = (audit: StockAuditRecord) => {
    setActiveAuditId(audit.id);
    setEditingItems(audit.items.map(i => ({ ...i })));
    setOverallRemarks(audit.overallRemarks || '');
  };

  // Toggle selection helpers
  const toggleProduct = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      filteredProducts.forEach(p => next.add(p.productId));
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  // Admin-only: Permanently remove selected products from Firebase inventory
  const handleRemoveSelectedProducts = async () => {
    if (!isAdmin || selectedIds.size === 0) return;
    const selectedProducts = allProducts.filter(p => selectedIds.has(p.productId));
    const rodIds = selectedProducts.filter(p => p.productType === 'rod').map(p => p.productId);
    const railIds = selectedProducts.filter(p => p.productType === 'rail').map(p => p.productId);
    const total = rodIds.length + railIds.length;
    if (total === 0) return;

    if (!window.confirm(`Permanently remove ${total} selected product(s) from Firebase inventory? This cannot be undone.`)) {
      return;
    }

    setSubmitting(true);
    setBanner(null);
    try {
      const res = await fetch('/api/inventory/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rodIds, railIds }),
      });
      const data = await res.json();
      if (!data?.success) {
        throw new Error(data?.message || 'Failed to remove selected products');
      }

      if (Array.isArray(data.rods) && Array.isArray(data.railStock)) {
        onInventoryUpdated?.(data.rods, data.railStock);
      }
      setSelectedIds(new Set());
      setBanner({
        type: 'success',
        text: `Removed ${total} product(s) from inventory and synced to Firebase.`,
      });
    } catch (err: unknown) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to remove products' });
    } finally {
      setSubmitting(false);
    }
  };

  // Download Excel / CSV Audit Sheet & Create Session
  const handleCreateAndDownloadSheet = async (format: 'xlsx' | 'csv') => {
    const selectedProducts = allProducts.filter(p => selectedIds.has(p.productId));
    if (selectedProducts.length === 0) {
      setBanner({ type: 'warning', text: 'Please select at least one product to include in the audit sheet.' });
      return;
    }

    setSubmitting(true);
    setBanner(null);
    try {
      const res = await fetch('/api/stock-audits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          title: auditTitle.trim() || `Warehouse Audit (${selectedProducts.length} items)`,
          auditorName: auditorName.trim() || userProfile?.displayName || 'Operator',
          sheetFormat: format,
          items: selectedProducts.map(p => ({
            productId: p.productId,
            productType: p.productType,
            sku: p.sku,
            name: p.name,
            brand: p.brand,
            spec: p.spec,
            lengthLabel: p.lengthLabel,
            systemStock: p.systemStock,
          })),
        }),
      });
      const data = await res.json();
      if (!data?.success || !data.audit) {
        throw new Error(data?.message || 'Failed to create audit session');
      }

      const created: StockAuditRecord = data.audit;
      setAudits(data.stockAudits || [created, ...audits]);

      // Build spreadsheet with Audit Session ID banner row + exact 7-column layout
      const aoa: (string | number)[][] = [
        [`Audit Session ID : ${created.id}`],
        ['Type', 'Product Name', 'Brand / Category', 'Length', 'System Stock', 'Actual Stock', 'Remarks'],
        ...created.items.map(it => [
          it.productType === 'rail' ? 'Guided Rail' : 'Chrome Rod',
          it.productType === 'rail' ? it.name : `${it.name} (${it.spec})`,
          it.brand || '',
          it.lengthLabel,
          it.systemStock,
          '',
          '',
        ]),
      ];

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 6 } }];
      ws['!cols'] = [
        { wch: 15 },
        { wch: 24 },
        { wch: 18 },
        { wch: 14 },
        { wch: 14 },
        { wch: 14 },
        { wch: 28 },
      ];
      XLSX.utils.book_append_sheet(wb, ws, 'Stock Audit Sheet');

      const dateTag = new Date().toISOString().slice(0, 10);
      const fileName = `BroCutPro_Audit_${created.id}_${dateTag}.${format}`;
      XLSX.writeFile(wb, fileName, { bookType: format === 'csv' ? 'csv' : 'xlsx' });

      loadAuditIntoEditor(created);
      setActiveTab('count');
      setBanner({
        type: 'success',
        text: `Audit Session ${created.id} created & ${format.toUpperCase()} downloaded (${created.items.length} products). Only these ${created.items.length} products can be updated in this session.`,
      });
    } catch (err: unknown) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to generate audit sheet' });
    } finally {
      setSubmitting(false);
    }
  };

  // Upload completed Excel/CSV audit sheet
  const handleUploadAuditSheet = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeAudit) return;

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const matrix = XLSX.utils.sheet_to_json<any[]>(firstSheet, { header: 1, defval: '' });

      if (!matrix || matrix.length === 0) {
        setBanner({ type: 'warning', text: 'The uploaded audit file is empty.' });
        return;
      }

      let detectedSessionId = '';
      let headerIdx = -1;
      for (let r = 0; r < Math.min(matrix.length, 10); r++) {
        const rowCells = (matrix[r] || []).map(c => String(c ?? '').trim());
        const joined = rowCells.join(' ');
        const sessionMatch = joined.match(/Audit Session ID\s*:\s*([A-Za-z0-9_-]+)/i);
        if (sessionMatch) {
          detectedSessionId = sessionMatch[1];
        }
        const lowerCells = rowCells.map(c => c.toLowerCase());
        if (lowerCells.includes('product name') || (lowerCells.includes('length') && lowerCells.includes('actual stock'))) {
          headerIdx = r;
          break;
        }
      }

      if (headerIdx === -1) {
        setBanner({ type: 'error', text: 'Could not find valid audit column headers (Type, Product Name, Length, Actual Stock).' });
        return;
      }

      const headers = (matrix[headerIdx] || []).map(h => String(h ?? '').trim().toLowerCase());
      const rows = matrix.slice(headerIdx + 1).filter(r => Array.isArray(r) && r.some(c => String(c ?? '').trim() !== ''));

      if (rows.length === 0) {
        setBanner({ type: 'warning', text: 'No product rows found in the uploaded audit sheet.' });
        return;
      }

      const allowedSet = new Set(activeAudit.allowedProductIds || activeAudit.items.map(i => i.productId));
      const matchedByProductId = new Map<string, { actual: number | null; remarks: string }>();
      let ignoredOutsideScope = 0;
      let mismatchedSessionRows = 0;

      if (detectedSessionId && detectedSessionId !== activeAudit.id) {
        mismatchedSessionRows = rows.length;
      }

      rows.forEach(rowArr => {
        const norm: Record<string, any> = {};
        headers.forEach((h, idx) => {
          if (h) norm[h] = rowArr[idx] ?? '';
        });

        const rowSessionId = String(norm['audit session id'] || norm['session id'] || '').trim();
        if (rowSessionId && rowSessionId !== activeAudit.id) {
          mismatchedSessionRows++;
        }

        const pid = String(norm['product id'] || norm['id'] || '').trim();
        const sku = String(norm['sku'] || '').trim();
        const rowType = String(norm['type'] || '').trim().toLowerCase();
        const rowName = String(norm['product name'] || '').trim().toLowerCase();
        const rowBrand = String(norm['brand / category'] || norm['brand'] || '').trim().toLowerCase();
        const rowLength = String(norm['length'] || '').trim().toLowerCase();

        let resolvedId = pid;
        if (!resolvedId && sku) {
          const foundBySku = activeAudit.items.find(i => i.sku.toLowerCase() === sku.toLowerCase());
          if (foundBySku) resolvedId = foundBySku.productId;
        }

        if (!resolvedId && rowName) {
          const foundByFields = activeAudit.items.find(i => {
            if (matchedByProductId.has(i.productId)) return false;
            const typeMatches = !rowType || (i.productType === 'rail' ? 'guided rail' : 'chrome rod') === rowType;
            const fullRodName = `${i.name} (${i.spec})`.toLowerCase();
            const nameMatches = i.name.toLowerCase() === rowName || fullRodName === rowName;
            const brandMatches = !rowBrand || String(i.brand || '').toLowerCase() === rowBrand;
            const lenMatches = !rowLength || i.lengthLabel.toLowerCase() === rowLength;
            return typeMatches && nameMatches && brandMatches && lenMatches;
          });
          if (foundByFields) resolvedId = foundByFields.productId;
        }

        if (!resolvedId || !allowedSet.has(resolvedId)) {
          ignoredOutsideScope++;
          return;
        }

        const rawActual = norm['actual stock'] ?? norm['actual qty'] ?? norm['physical stock'] ?? norm['counted'] ?? '';
        const actualNum = rawActual !== '' && rawActual !== null && rawActual !== undefined
          ? Number(rawActual)
          : null;
        const remarks = String(norm['remarks'] || norm['feedback'] || norm['notes'] || '').trim();

        if (actualNum !== null && Number.isFinite(actualNum) && actualNum >= 0) {
          matchedByProductId.set(resolvedId, { actual: actualNum, remarks });
        } else if (remarks) {
          matchedByProductId.set(resolvedId, { actual: null, remarks });
        }
      });

      let updatedCount = 0;
      setEditingItems(prev =>
        prev.map(item => {
          const match = matchedByProductId.get(item.productId);
          if (!match) return item;
          updatedCount++;
          const nextActual = match.actual !== null ? match.actual : item.actualStock;
          const nextDiff = nextActual !== null ? Number((nextActual - item.systemStock).toFixed(2)) : 0;
          return {
            ...item,
            actualStock: nextActual,
            difference: nextDiff,
            remarks: match.remarks || item.remarks || '',
          };
        })
      );

      const warnings: string[] = [];
      if (ignoredOutsideScope > 0) {
        warnings.push(`${ignoredOutsideScope} row(s) were rejected because they were not in this audit session's downloaded list.`);
      }
      if (mismatchedSessionRows > 0) {
        warnings.push(`${mismatchedSessionRows} row(s) had a different Audit Session ID.`);
      }

      setBanner({
        type: warnings.length > 0 ? 'warning' : 'success',
        text: `Imported counts for ${updatedCount} product(s) from "${file.name}". ${warnings.join(' ')} Review differences below and submit for Admin approval.`,
      });
    } catch (err: unknown) {
      setBanner({ type: 'error', text: `Failed to parse uploaded file: ${err instanceof Error ? err.message : 'Invalid file'}` });
    }
  };

  // Manual count / remark edit
  const handleManualActualChange = (productId: string, val: string) => {
    setEditingItems(prev =>
      prev.map(item => {
        if (item.productId !== productId) return item;
        if (val.trim() === '') {
          return { ...item, actualStock: null, difference: 0 };
        }
        const num = Math.max(0, Number(val));
        const safeNum = Number.isFinite(num) ? num : 0;
        return {
          ...item,
          actualStock: safeNum,
          difference: Number((safeNum - item.systemStock).toFixed(2)),
        };
      })
    );
  };

  const handleManualRemarkChange = (productId: string, val: string) => {
    setEditingItems(prev =>
      prev.map(item => (item.productId === productId ? { ...item, remarks: val } : item))
    );
  };

  // Submit counts for Admin Approval (NO stock mutation yet!)
  const handleSubmitForApproval = async () => {
    if (!activeAudit) return;
    const uncounted = editingItems.filter(i => i.actualStock === null || i.actualStock === undefined);
    if (uncounted.length === editingItems.length) {
      setBanner({ type: 'warning', text: 'Please enter Actual Stock for at least one product or upload a completed sheet.' });
      return;
    }

    setSubmitting(true);
    setBanner(null);
    try {
      const res = await fetch('/api/stock-audits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'submit',
          auditId: activeAudit.id,
          auditorName: auditorName.trim() || userProfile?.displayName || activeAudit.auditorName,
          overallRemarks,
          items: editingItems.map(i => ({
            productId: i.productId,
            actualStock: i.actualStock,
            remarks: i.remarks || '',
          })),
        }),
      });
      const data = await res.json();
      if (!data?.success) throw new Error(data?.message || 'Failed to submit audit');

      setAudits(data.stockAudits || []);
      const pending = (data.stockAudits || []).filter((a: StockAuditRecord) => a.status === 'pending_approval').length;
      onAuditsCountChange?.(pending);

      setExpandedAuditId(activeAudit.id);
      setActiveTab('history');
      setBanner({
        type: 'info',
        text: 'Audit submitted for Admin Review! Inventory has NOT been modified yet—waiting for Admin approval.',
      });
    } catch (err: unknown) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Submission failed' });
    } finally {
      setSubmitting(false);
    }
  };

  // Admin Approve & Update Firebase Inventory
  const handleApproveAudit = async (auditId: string) => {
    if (!isAdmin) return;
    if (!window.confirm('Approve this stock audit and update Firebase inventory for all audited products?')) return;

    setSubmitting(true);
    setBanner(null);
    try {
      const res = await fetch('/api/stock-audits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'approve',
          auditId,
          adminRemarks,
        }),
      });
      const data = await res.json();
      if (!data?.success) throw new Error(data?.message || 'Approval failed');

      setAudits(data.stockAudits || []);
      const pending = (data.stockAudits || []).filter((a: StockAuditRecord) => a.status === 'pending_approval').length;
      onAuditsCountChange?.(pending);
      setAdminRemarks('');

      if (Array.isArray(data.rods) && Array.isArray(data.railStock)) {
        onInventoryUpdated?.(data.rods, data.railStock);
      }

      setBanner({
        type: 'success',
        text: 'Audit approved! Firebase inventory has been updated and audit history recorded.',
      });
    } catch (err: unknown) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Approval error' });
    } finally {
      setSubmitting(false);
    }
  };

  // Admin Reject Audit
  const handleRejectAudit = async (auditId: string) => {
    if (!isAdmin) return;
    if (!window.confirm('Reject this stock audit? Inventory will remain unchanged.')) return;

    setSubmitting(true);
    setBanner(null);
    try {
      const res = await fetch('/api/stock-audits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reject',
          auditId,
          adminRemarks,
        }),
      });
      const data = await res.json();
      if (!data?.success) throw new Error(data?.message || 'Rejection failed');

      setAudits(data.stockAudits || []);
      const pending = (data.stockAudits || []).filter((a: StockAuditRecord) => a.status === 'pending_approval').length;
      onAuditsCountChange?.(pending);
      setAdminRemarks('');

      setBanner({ type: 'info', text: 'Audit rejected. Inventory remains unchanged.' });
    } catch (err: unknown) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Rejection error' });
    } finally {
      setSubmitting(false);
    }
  };

  // Export completed audit report from history
  const handleExportAuditReport = (audit: StockAuditRecord) => {
    const rows = audit.items.map(it => ({
      'Audit ID': audit.id,
      'Status': audit.status,
      'Auditor': audit.submittedBy || audit.auditorName,
      'Approved By': audit.approvedBy || '',
      'SKU': it.sku,
      'Product Name': it.name,
      'Spec': it.spec,
      'Length': it.lengthLabel,
      'System Stock (Old)': it.oldStockAtApproval ?? it.systemStock,
      'Actual Stock': it.actualStock ?? '',
      'Difference': it.difference,
      'Approved Change': it.approvedChange ?? '',
      'Remarks': it.remarks || '',
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Audit Report');
    XLSX.writeFile(wb, `Audit_Report_${audit.id}.xlsx`);
  };

  const countStats = useMemo(() => {
    const total = editingItems.length;
    const counted = editingItems.filter(i => i.actualStock !== null && i.actualStock !== undefined).length;
    const discrepancies = editingItems.filter(i => i.actualStock !== null && i.difference !== 0).length;
    const netDiff = editingItems.reduce((acc, i) => acc + (i.actualStock !== null ? i.difference : 0), 0);
    return { total, counted, discrepancies, netDiff };
  }, [editingItems]);

  const resumableAudits = useMemo(
    () => audits.filter(a => a.status === 'draft' || a.status === 'pending_approval'),
    [audits]
  );

  const filteredHistory = useMemo(
    () => audits.filter(a => historyFilter === 'all' || a.status === historyFilter),
    [audits, historyFilter]
  );

  const pendingReviewCount = useMemo(
    () => audits.filter(a => a.status === 'pending_approval').length,
    [audits]
  );

  if (!isOpen) return null;

  return (
    <div
      className="modal-overlay"
      id="auditStockModalOverlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auditStockModalTitle"
      style={{ zIndex: 99990 }}
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card"
        style={{
          maxWidth: '1160px',
          width: '96vw',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: '24px',
          padding: '1.5rem 1.85rem',
          background: '#ffffff',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
            <div style={{ width: '42px', height: '42px', borderRadius: '12px', background: '#eef2ff', color: '#4f46e5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 11l3 3L22 4"></path>
                <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path>
              </svg>
            </div>
            <div>
              <h3 id="auditStockModalTitle" style={{ fontSize: '1.22rem', fontWeight: 800, margin: 0, color: '#0f172a' }}>
                Stock Audit &amp; Reconciliation
              </h3>
              <p style={{ fontSize: '0.8rem', color: '#64748b', margin: '2px 0 0 0' }}>
                Download audit sheet, count physical stock, review discrepancies, and apply approved updates to Firebase
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Audit Stock"
            style={{ width: '36px', height: '36px', borderRadius: '50%', background: '#f1f5f9', border: 'none', fontSize: '1.25rem', color: '#64748b', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            &times;
          </button>
        </div>

        {/* Navigation Tabs */}
        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.75rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setActiveTab('create')}
            style={{
              padding: '0.5rem 1rem',
              borderRadius: '9999px',
              border: 'none',
              fontSize: '0.82rem',
              fontWeight: 700,
              cursor: 'pointer',
              background: activeTab === 'create' ? '#4f46e5' : '#f1f5f9',
              color: activeTab === 'create' ? '#ffffff' : '#475569',
            }}
          >
            1. Select &amp; Download Sheet
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('count')}
            style={{
              padding: '0.5rem 1rem',
              borderRadius: '9999px',
              border: 'none',
              fontSize: '0.82rem',
              fontWeight: 700,
              cursor: 'pointer',
              background: activeTab === 'count' ? '#4f46e5' : '#f1f5f9',
              color: activeTab === 'count' ? '#ffffff' : '#475569',
            }}
          >
            2. Enter Counts / Upload Sheet
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            style={{
              padding: '0.5rem 1rem',
              borderRadius: '9999px',
              border: 'none',
              fontSize: '0.82rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              background: activeTab === 'history' ? '#4f46e5' : '#f1f5f9',
              color: activeTab === 'history' ? '#ffffff' : '#475569',
            }}
          >
            <span>3. Admin Review &amp; History</span>
            {pendingReviewCount > 0 && (
              <span style={{ background: '#ef4444', color: '#fff', fontSize: '0.7rem', padding: '1px 7px', borderRadius: '9999px', fontWeight: 800 }}>
                {pendingReviewCount}
              </span>
            )}
          </button>
        </div>

        {/* Status Banner */}
        {banner && (
          <div
            style={{
              marginBottom: '0.85rem',
              padding: '0.65rem 1rem',
              borderRadius: '12px',
              fontSize: '0.82rem',
              fontWeight: 600,
              background:
                banner.type === 'success' ? '#ecfdf5' :
                banner.type === 'warning' ? '#fffbeb' :
                banner.type === 'error' ? '#fef2f2' : '#eff6ff',
              color:
                banner.type === 'success' ? '#065f46' :
                banner.type === 'warning' ? '#92400e' :
                banner.type === 'error' ? '#991b1b' : '#1e40af',
              border: `1px solid ${
                banner.type === 'success' ? '#a7f3d0' :
                banner.type === 'warning' ? '#fde68a' :
                banner.type === 'error' ? '#fecaca' : '#bfdbfe'
              }`,
            }}
          >
            {banner.text}
          </div>
        )}

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', paddingRight: '4px' }}>
          {/* TAB 1: SELECT PRODUCTS & DOWNLOAD AUDIT SHEET */}
          {activeTab === 'create' && (
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', marginBottom: '0.85rem' }}>
                <div>
                  <label style={{ fontSize: '0.76rem', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '4px' }}>
                    Audit Title / Reference
                  </label>
                  <input
                    type="text"
                    className="input-control"
                    placeholder="e.g. Monthly Warehouse Audit"
                    value={auditTitle}
                    onChange={e => setAuditTitle(e.target.value)}
                    style={{ width: '100%', height: '38px', borderRadius: '10px', border: '1px solid #e2e8f0', padding: '0 0.75rem', fontSize: '0.84rem' }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.76rem', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '4px' }}>
                    Auditor Name
                  </label>
                  <input
                    type="text"
                    className="input-control"
                    value={auditorName}
                    onChange={e => setAuditorName(e.target.value)}
                    style={{ width: '100%', height: '38px', borderRadius: '10px', border: '1px solid #e2e8f0', padding: '0 0.75rem', fontSize: '0.84rem' }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.76rem', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '4px' }}>
                    Filter Inventory
                  </label>
                  <input
                    type="text"
                    className="input-control"
                    placeholder="Search SKU, name, diameter, length..."
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    style={{ width: '100%', height: '38px', borderRadius: '10px', border: '1px solid #e2e8f0', padding: '0 0.75rem', fontSize: '0.84rem' }}
                  />
                </div>
              </div>

              {/* Filter by Brand & Size (Dia / Model) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.65rem', marginBottom: '0.85rem', background: '#f8fafc', padding: '0.75rem 0.9rem', borderRadius: '14px', border: '1px solid #e2e8f0' }}>
                <div>
                  <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '4px' }}>
                    Brand / Category
                  </label>
                  <select
                    className="input-control"
                    value={brandFilter}
                    onChange={e => {
                      setBrandFilter(e.target.value);
                      setSizeFilter('all');
                    }}
                    style={{ width: '100%', height: '36px', borderRadius: '9px', border: '1px solid #cbd5e1', padding: '0 0.65rem', fontSize: '0.82rem', background: '#ffffff' }}
                  >
                    <option value="all">All Brands ({availableBrands.length})</option>
                    {availableBrands.map(b => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '4px' }}>
                    Size (Diameter / Model)
                  </label>
                  <select
                    className="input-control"
                    value={sizeFilter}
                    onChange={e => setSizeFilter(e.target.value)}
                    style={{ width: '100%', height: '36px', borderRadius: '9px', border: '1px solid #cbd5e1', padding: '0 0.65rem', fontSize: '0.82rem', background: '#ffffff' }}
                  >
                    <option value="all">All Sizes ({availableSizes.length})</option>
                    {availableSizes.map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>

                {(brandFilter !== 'all' || sizeFilter !== 'all' || searchQuery !== '' || typeFilter !== 'all') && (
                  <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setTypeFilter('all');
                        setBrandFilter('all');
                        setSizeFilter('all');
                        setSearchQuery('');
                      }}
                      style={{ height: '36px', padding: '0 0.9rem', borderRadius: '9px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#475569', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer', width: '100%' }}
                    >
                      ↺ Reset Filters
                    </button>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  {(['all', 'rod', 'rail'] as const).map(t => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setTypeFilter(t);
                        setBrandFilter('all');
                        setSizeFilter('all');
                      }}
                      style={{
                        padding: '0.35rem 0.8rem',
                        borderRadius: '9999px',
                        border: '1px solid #cbd5e1',
                        fontSize: '0.76rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: typeFilter === t ? '#0f172a' : '#ffffff',
                        color: typeFilter === t ? '#ffffff' : '#475569',
                      }}
                    >
                      {t === 'all' ? 'All Products' : t === 'rod' ? 'Chrome Rods' : 'Guided Rails'}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={selectAllFiltered}
                    style={{ padding: '0.35rem 0.8rem', borderRadius: '9999px', border: '1px solid #c7d2fe', background: '#eef2ff', color: '#4338ca', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                  >
                    Select All Filtered ({filteredProducts.length})
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    style={{ padding: '0.35rem 0.8rem', borderRadius: '9999px', border: '1px solid #e2e8f0', background: '#ffffff', color: '#64748b', fontSize: '0.76rem', fontWeight: 600, cursor: 'pointer' }}
                  >
                    Clear ({selectedIds.size})
                  </button>
                </div>

                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {isAdmin && selectedIds.size > 0 && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleRemoveSelectedProducts}
                      title="Permanently delete selected products from Firebase inventory (Admin Only)"
                      style={{
                        padding: '0.45rem 1rem',
                        borderRadius: '9999px',
                        border: '1px solid #fecaca',
                        background: '#fef2f2',
                        color: '#dc2626',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: submitting ? 'not-allowed' : 'pointer',
                      }}
                    >
                      🗑 Remove ({selectedIds.size})
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={submitting || selectedIds.size === 0}
                    onClick={() => handleCreateAndDownloadSheet('csv')}
                    style={{
                      padding: '0.45rem 1rem',
                      borderRadius: '9999px',
                      border: '1px solid #cbd5e1',
                      background: '#ffffff',
                      color: '#0f172a',
                      fontSize: '0.8rem',
                      fontWeight: 700,
                      cursor: selectedIds.size === 0 ? 'not-allowed' : 'pointer',
                      opacity: selectedIds.size === 0 ? 0.5 : 1,
                    }}
                  >
                    ⬇ Download CSV ({selectedIds.size})
                  </button>
                  <button
                    type="button"
                    disabled={submitting || selectedIds.size === 0}
                    onClick={() => handleCreateAndDownloadSheet('xlsx')}
                    style={{
                      padding: '0.45rem 1.15rem',
                      borderRadius: '9999px',
                      border: 'none',
                      background: '#4f46e5',
                      color: '#ffffff',
                      fontSize: '0.8rem',
                      fontWeight: 700,
                      cursor: selectedIds.size === 0 ? 'not-allowed' : 'pointer',
                      opacity: selectedIds.size === 0 ? 0.5 : 1,
                    }}
                  >
                    ⬇ Download Excel (.xlsx) &amp; Start Audit ({selectedIds.size})
                  </button>
                </div>
              </div>

              <div style={{ border: '1px solid #e2e8f0', borderRadius: '14px', overflow: 'hidden' }}>
                <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                  <thead style={{ background: '#f8fafc' }}>
                    <tr>
                      <th style={{ width: '40px', textAlign: 'center', padding: '10px' }}>✓</th>
                      <th style={{ textAlign: 'left', padding: '10px' }}>Type</th>
                      <th style={{ textAlign: 'left', padding: '10px' }}>Spec</th>
                      <th style={{ textAlign: 'right', padding: '10px' }}>Length</th>
                      <th style={{ textAlign: 'right', padding: '10px' }}>System Stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredProducts.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', padding: '2rem', color: '#94a3b8' }}>
                          No warehouse products match your filter.
                        </td>
                      </tr>
                    ) : (
                      filteredProducts.slice(0, 200).map(p => {
                        const checked = selectedIds.has(p.productId);
                        return (
                          <tr
                            key={p.productId}
                            onClick={() => toggleProduct(p.productId)}
                            style={{ borderTop: '1px solid #f1f5f9', cursor: 'pointer', background: checked ? '#eef2ff' : '#ffffff' }}
                          >
                            <td style={{ textAlign: 'center', padding: '9px' }}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {}}
                                style={{ width: '15px', height: '15px', accentColor: '#4f46e5', cursor: 'pointer' }}
                              />
                            </td>
                            <td style={{ padding: '9px' }}>
                              <span
                                style={{
                                  fontSize: '0.72rem',
                                  fontWeight: 700,
                                  padding: '2px 8px',
                                  borderRadius: '9999px',
                                  background: p.productType === 'rail' ? '#f0fdf4' : '#f0fdfa',
                                  color: p.productType === 'rail' ? '#15803d' : '#0f766e',
                                }}
                              >
                                {p.productType === 'rail' ? 'Guided Rail' : 'Chrome Rod'}
                              </span>
                            </td>
                            <td style={{ padding: '9px', color: '#475569' }}>{p.spec}</td>
                            <td style={{ padding: '9px', textAlign: 'right', fontFamily: 'monospace' }}>{p.lengthLabel}</td>
                            <td style={{ padding: '9px', textAlign: 'right', fontWeight: 700, color: '#0f172a' }}>{p.systemStock}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: UPLOAD COMPLETED SHEET OR ENTER COUNTS MANUALLY */}
          {activeTab === 'count' && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem', background: '#f8fafc', padding: '0.85rem 1rem', borderRadius: '14px', border: '1px solid #e2e8f0' }}>
                <div style={{ flex: '1', minWidth: '240px' }}>
                  <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '4px' }}>
                    Active Audit Session (Scoped to Downloaded Products Only)
                  </label>
                  <select
                    className="input-control"
                    value={activeAuditId}
                    onChange={e => {
                      const found = audits.find(a => a.id === e.target.value);
                      if (found) loadAuditIntoEditor(found);
                    }}
                    style={{ width: '100%', height: '38px', borderRadius: '10px', border: '1px solid #cbd5e1', padding: '0 0.75rem', fontSize: '0.84rem', background: '#ffffff' }}
                  >
                    <option value="">-- Select an audit session --</option>
                    {resumableAudits.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.title || a.id} • {a.items.length} items ({a.status === 'pending_approval' ? 'Pending Review' : 'Draft'})
                      </option>
                    ))}
                  </select>
                </div>

                {activeAudit && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <label
                      style={{
                        padding: '0.5rem 1rem',
                        borderRadius: '9999px',
                        background: '#ffffff',
                        border: '1px solid #4f46e5',
                        color: '#4f46e5',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                      }}
                    >
                      <span>⬆ Upload Completed Excel / CSV</span>
                      <input type="file" accept=".xlsx,.xls,.csv" onChange={handleUploadAuditSheet} style={{ display: 'none' }} />
                    </label>
                  </div>
                )}
              </div>

              {!activeAudit ? (
                <div style={{ textAlign: 'center', padding: '2.5rem', color: '#64748b', border: '1px dashed #cbd5e1', borderRadius: '16px' }}>
                  <p style={{ fontWeight: 700, marginBottom: '0.5rem' }}>No Active Audit Session Selected</p>
                  <p style={{ fontSize: '0.84rem', marginBottom: '1rem' }}>
                    Go to <strong>1. Select &amp; Download Sheet</strong> to create an audit session, or select an existing draft above.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('create')}
                    style={{ padding: '0.45rem 1.1rem', borderRadius: '9999px', border: 'none', background: '#4f46e5', color: '#fff', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
                  >
                    Start New Audit Session
                  </button>
                </div>
              ) : (
                <div>
                  <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
                    <div style={{ padding: '0.55rem 0.9rem', borderRadius: '10px', background: '#f1f5f9', fontSize: '0.8rem', fontWeight: 700 }}>
                      Allowed Products: {countStats.total}
                    </div>
                    <div style={{ padding: '0.55rem 0.9rem', borderRadius: '10px', background: '#eef2ff', color: '#4338ca', fontSize: '0.8rem', fontWeight: 700 }}>
                      Counted: {countStats.counted} / {countStats.total}
                    </div>
                    <div style={{ padding: '0.55rem 0.9rem', borderRadius: '10px', background: countStats.discrepancies > 0 ? '#fef2f2' : '#ecfdf5', color: countStats.discrepancies > 0 ? '#b91c1c' : '#047857', fontSize: '0.8rem', fontWeight: 700 }}>
                      Discrepancies: {countStats.discrepancies}
                    </div>
                    <div style={{ padding: '0.55rem 0.9rem', borderRadius: '10px', background: '#fffbeb', color: '#92400e', fontSize: '0.8rem', fontWeight: 700 }}>
                      Net Difference: {countStats.netDiff > 0 ? `+${countStats.netDiff}` : countStats.netDiff}
                    </div>
                  </div>

                  <div style={{ border: '1px solid #e2e8f0', borderRadius: '14px', overflow: 'hidden', marginBottom: '0.85rem' }}>
                    <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                      <thead style={{ background: '#f8fafc' }}>
                        <tr>
                          <th style={{ textAlign: 'left', padding: '10px' }}>Spec &amp; Length</th>
                          <th style={{ textAlign: 'right', padding: '10px' }}>System Stock</th>
                          <th style={{ textAlign: 'center', padding: '10px', width: '120px' }}>Actual Stock</th>
                          <th style={{ textAlign: 'center', padding: '10px', width: '100px' }}>Difference</th>
                          <th style={{ textAlign: 'left', padding: '10px' }}>Remarks / Feedback</th>
                        </tr>
                      </thead>
                      <tbody>
                        {editingItems.map(item => {
                          const hasActual = item.actualStock !== null && item.actualStock !== undefined;
                          const diff = hasActual ? item.difference : 0;
                          return (
                            <tr key={item.productId} style={{ borderTop: '1px solid #f1f5f9' }}>
                              <td style={{ padding: '8px 10px', color: '#0f172a', fontWeight: 600 }}>
                                {item.spec} &bull; {item.lengthLabel}
                              </td>
                              <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700 }}>{item.systemStock}</td>
                              <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  placeholder="Enter qty"
                                  value={hasActual ? String(item.actualStock) : ''}
                                  onChange={e => handleManualActualChange(item.productId, e.target.value)}
                                  style={{ width: '95px', height: '32px', borderRadius: '8px', border: '1px solid #cbd5e1', padding: '0 8px', textAlign: 'center', fontWeight: 700 }}
                                />
                              </td>
                              <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                                {!hasActual ? (
                                  <span style={{ color: '#94a3b8' }}>—</span>
                                ) : (
                                  <span
                                    style={{
                                      padding: '2px 9px',
                                      borderRadius: '9999px',
                                      fontWeight: 800,
                                      fontSize: '0.76rem',
                                      background: diff < 0 ? '#fef2f2' : diff > 0 ? '#ecfdf5' : '#f1f5f9',
                                      color: diff < 0 ? '#dc2626' : diff > 0 ? '#059669' : '#64748b',
                                    }}
                                  >
                                    {diff > 0 ? `+${diff}` : diff}
                                  </span>
                                )}
                              </td>
                              <td style={{ padding: '8px 10px' }}>
                                <input
                                  type="text"
                                  placeholder="Reason / remark..."
                                  value={item.remarks || ''}
                                  onChange={e => handleManualRemarkChange(item.productId, e.target.value)}
                                  style={{ width: '100%', height: '32px', borderRadius: '8px', border: '1px solid #e2e8f0', padding: '0 8px', fontSize: '0.8rem' }}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
                    <input
                      type="text"
                      placeholder="Overall audit remarks / feedback..."
                      value={overallRemarks}
                      onChange={e => setOverallRemarks(e.target.value)}
                      style={{ flex: 1, minWidth: '250px', height: '38px', borderRadius: '10px', border: '1px solid #e2e8f0', padding: '0 0.85rem', fontSize: '0.84rem' }}
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleSubmitForApproval}
                      style={{
                        height: '40px',
                        padding: '0 1.4rem',
                        borderRadius: '9999px',
                        border: 'none',
                        background: '#0d9488',
                        color: '#ffffff',
                        fontWeight: 700,
                        fontSize: '0.84rem',
                        cursor: 'pointer',
                      }}
                    >
                      {submitting ? 'Submitting...' : 'Submit for Admin Approval'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: ADMIN REVIEW & AUDIT HISTORY */}
          {activeTab === 'history' && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.85rem' }}>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  {(['all', 'pending_approval', 'approved', 'rejected', 'draft'] as const).map(st => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setHistoryFilter(st)}
                      style={{
                        padding: '0.35rem 0.85rem',
                        borderRadius: '9999px',
                        border: '1px solid #cbd5e1',
                        fontSize: '0.76rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: historyFilter === st ? '#0f172a' : '#ffffff',
                        color: historyFilter === st ? '#ffffff' : '#475569',
                      }}
                    >
                      {st === 'all' ? 'All' : st === 'pending_approval' ? 'Pending Review' : st.charAt(0).toUpperCase() + st.slice(1)}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={fetchAudits}
                  style={{ padding: '0.35rem 0.85rem', borderRadius: '9999px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                >
                  ↻ Refresh
                </button>
              </div>

              {loadingAudits ? (
                <div style={{ textAlign: 'center', padding: '2rem', color: '#64748b' }}>Loading audit history...</div>
              ) : filteredHistory.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2.5rem', color: '#94a3b8', border: '1px dashed #e2e8f0', borderRadius: '14px' }}>
                  No stock audit sessions found.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {filteredHistory.map(audit => {
                    const isExpanded = expandedAuditId === audit.id;
                    const discrepancies = audit.items.filter(i => i.actualStock !== null && i.difference !== 0);
                    const statusColors =
                      audit.status === 'approved' ? { bg: '#ecfdf5', fg: '#047857', label: 'Approved' } :
                      audit.status === 'rejected' ? { bg: '#fef2f2', fg: '#b91c1c', label: 'Rejected' } :
                      audit.status === 'pending_approval' ? { bg: '#fffbeb', fg: '#b45309', label: 'Pending Admin Review' } :
                      { bg: '#f1f5f9', fg: '#475569', label: 'Draft' };

                    const displayItems = onlyDiscrepancies
                      ? audit.items.filter(i => i.actualStock !== null && i.difference !== 0)
                      : audit.items;

                    return (
                      <div key={audit.id} style={{ border: '1px solid #e2e8f0', borderRadius: '16px', padding: '1rem 1.15rem', background: '#ffffff' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.65rem' }}>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: '0.96rem', color: '#0f172a' }}>{audit.title || audit.id}</strong>
                              <span style={{ padding: '2px 9px', borderRadius: '9999px', fontSize: '0.72rem', fontWeight: 800, background: statusColors.bg, color: statusColors.fg }}>
                                {statusColors.label}
                              </span>
                            </div>
                            <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: '4px' }}>
                              Auditor: <strong>{audit.submittedBy || audit.auditorName}</strong> &bull; Date: {new Date(audit.submittedAt || audit.createdAt).toLocaleString()} &bull; Items: <strong>{audit.items.length}</strong> &bull; Discrepancies: <strong style={{ color: discrepancies.length > 0 ? '#dc2626' : '#059669' }}>{discrepancies.length}</strong>
                              {audit.approvedBy && <> &bull; Approved by <strong>{audit.approvedBy}</strong> ({new Date(audit.approvedAt || Date.now()).toLocaleString()})</>}
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              onClick={() => handleExportAuditReport(audit)}
                              style={{ padding: '0.35rem 0.8rem', borderRadius: '9999px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                            >
                              ⬇ Report
                            </button>
                            <button
                              type="button"
                              onClick={() => setExpandedAuditId(isExpanded ? null : audit.id)}
                              style={{ padding: '0.35rem 0.85rem', borderRadius: '9999px', border: 'none', background: '#eef2ff', color: '#4338ca', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                            >
                              {isExpanded ? 'Hide Details' : 'Review Details'}
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div style={{ marginTop: '0.9rem', paddingTop: '0.9rem', borderTop: '1px solid #f1f5f9' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.6rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}>
                                <input type="checkbox" checked={onlyDiscrepancies} onChange={e => setOnlyDiscrepancies(e.target.checked)} />
                                <span>Show discrepancies only ({discrepancies.length})</span>
                              </label>
                              {audit.overallRemarks && (
                                <div style={{ fontSize: '0.78rem', color: '#475569' }}>
                                  <strong>Auditor Notes:</strong> {audit.overallRemarks}
                                </div>
                              )}
                            </div>

                            <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden', marginBottom: '0.85rem' }}>
                              <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.79rem' }}>
                                <thead style={{ background: '#f8fafc' }}>
                                  <tr>
                                    <th style={{ textAlign: 'left', padding: '8px 10px' }}>Spec &amp; Length</th>
                                    <th style={{ textAlign: 'right', padding: '8px 10px' }}>Old Stock</th>
                                    <th style={{ textAlign: 'right', padding: '8px 10px' }}>Actual Stock</th>
                                    <th style={{ textAlign: 'center', padding: '8px 10px' }}>Difference</th>
                                    <th style={{ textAlign: 'center', padding: '8px 10px' }}>Approved Change</th>
                                    <th style={{ textAlign: 'left', padding: '8px 10px' }}>Remarks</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {displayItems.map(it => (
                                    <tr key={it.productId} style={{ borderTop: '1px solid #f1f5f9' }}>
                                      <td style={{ padding: '7px 10px' }}>
                                        <div style={{ fontWeight: 700, color: '#0f172a' }}>{it.spec} &bull; {it.lengthLabel}</div>
                                        {it.brand && <div style={{ fontSize: '0.7rem', color: '#64748b' }}>{it.brand}</div>}
                                      </td>
                                      <td style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 600 }}>{it.oldStockAtApproval ?? it.systemStock}</td>
                                      <td style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 700 }}>{it.actualStock ?? '—'}</td>
                                      <td style={{ padding: '7px 10px', textAlign: 'center' }}>
                                        <span style={{ fontWeight: 800, color: it.difference < 0 ? '#dc2626' : it.difference > 0 ? '#059669' : '#64748b' }}>
                                          {it.actualStock === null ? '—' : it.difference > 0 ? `+${it.difference}` : it.difference}
                                        </span>
                                      </td>
                                      <td style={{ padding: '7px 10px', textAlign: 'center', fontWeight: 700 }}>
                                        {it.approvedChange !== undefined ? (it.approvedChange > 0 ? `+${it.approvedChange}` : it.approvedChange) : '—'}
                                      </td>
                                      <td style={{ padding: '7px 10px', color: '#475569' }}>{it.remarks || '—'}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>

                            {audit.status === 'pending_approval' && (
                              isAdmin ? (
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.65rem', background: '#fffbeb', padding: '0.75rem 1rem', borderRadius: '12px', border: '1px solid #fde68a' }}>
                                  <input
                                    type="text"
                                    placeholder="Admin review remarks (optional)..."
                                    value={adminRemarks}
                                    onChange={e => setAdminRemarks(e.target.value)}
                                    style={{ flex: 1, minWidth: '220px', height: '36px', borderRadius: '8px', border: '1px solid #fcd34d', padding: '0 0.75rem', fontSize: '0.8rem', background: '#ffffff' }}
                                  />
                                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                                    <button
                                      type="button"
                                      disabled={submitting}
                                      onClick={() => handleRejectAudit(audit.id)}
                                      style={{ height: '36px', padding: '0 1rem', borderRadius: '9999px', border: '1px solid #fca5a5', background: '#fef2f2', color: '#b91c1c', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
                                    >
                                      Reject
                                    </button>
                                    <button
                                      type="button"
                                      disabled={submitting}
                                      onClick={() => handleApproveAudit(audit.id)}
                                      style={{ height: '36px', padding: '0 1.2rem', borderRadius: '9999px', border: 'none', background: '#059669', color: '#ffffff', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
                                    >
                                      ✓ Approve &amp; Update Firebase Inventory
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div style={{ padding: '0.65rem 1rem', borderRadius: '10px', background: '#eff6ff', color: '#1e40af', fontSize: '0.8rem', fontWeight: 600 }}>
                                  Pending Administrator review. Only an Admin can approve and apply stock updates to Firebase.
                                </div>
                              )
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

