import { useMemo, useState } from 'react';
import { Copy, FileText, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { errorInfo } from '../lib/errors';
import type { Template } from '../lib/types';
import { plural, relativeTime } from '../lib/format';
import { useApiData, useGeneralSettings } from '../hooks/useApiData';
import { Badge, Button, Card, cx, EmptyState, ErrorBanner, PageHeader, Skeleton } from '../components/ui';
import { Field, inputClass, TextInput } from '../components/form';
import { ConfirmDialog, Dialog } from '../components/Dialog';
import { MessageEditor } from '../components/MessageEditor';
import { fold } from '../components/GroupPicker';
import { useToast } from '../components/Toast';

interface Draft { id: number | null; name: string; body: string }

/** Create/edit dialog for one template. */
export function TemplateDialog({ draft, onClose, onSaved }: { draft: Draft | null; onClose: () => void; onSaved: (t: Template) => void }) {
  const [form, setForm] = useState<Draft>(draft ?? { id: null, name: '', body: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; details: string[] } | null>(null);
  const settings = useGeneralSettings();
  const [lastDraft, setLastDraft] = useState(draft);
  if (draft !== lastDraft) { setLastDraft(draft); if (draft) { setForm(draft); setError(null); } }

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const t = await api<Template>(form.id ? `/templates/${form.id}` : '/templates', {
        method: form.id ? 'PATCH' : 'POST',
        json: { name: form.name.trim(), body: form.body },
      });
      onSaved(t);
    } catch (err) {
      setError(errorInfo(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={!!draft}
      onClose={onClose}
      wide
      title={form.id ? 'Edit template' : 'New template'}
      footer={<>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="primary" busy={saving} onClick={save} disabled={!form.name.trim() || !form.body.trim()}>{form.id ? 'Save' : 'Create template'}</Button>
      </>}
    >
      {error && (
        <div role="alert" className="mb-3 rounded-lg border border-red-600/20 bg-red-50 px-3 py-2 text-red-800 dark:bg-red-950 dark:text-red-300">
          <p>{error.message}</p>
          {error.details.length > 0 && <ul className="mt-1 list-disc pl-5">{error.details.map((d) => <li key={d}>{d}</li>)}</ul>}
        </div>
      )}
      <Field label="Name" className="mb-4" hint="Shown when you pick a template in a schedule.">
        {(p) => <TextInput {...p} value={form.name} maxLength={settings?.limits.name ?? 100} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Weekly football reminder" autoFocus />}
      </Field>
      <p className="mb-1 text-sm font-medium">Text</p>
      <MessageEditor value={form.body} onChange={(body) => setForm({ ...form, body })} maxLength={settings?.limits.messageLength} label="Template text" />
      {form.id != null && <p className="mt-3 text-xs text-slate-500 dark:text-neutral-400">Changes apply to every schedule that uses this template, from its next send.</p>}
    </Dialog>
  );
}

export function Templates() {
  const { data, error, loading, reload } = useApiData<{ templates: Template[] }>('/templates');
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<{ template: Template; usedBy?: { id: string; name: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const shown = useMemo(() => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    return (data?.templates ?? []).filter((t) => {
      const hay = fold(`${t.name} ${t.body}`);
      return words.every((w) => hay.includes(w));
    });
  }, [data, q]);

  const duplicate = async (t: Template) => {
    try {
      const copy = await api<Template>(`/templates/${t.id}/duplicate`, { method: 'POST' });
      toast('success', `Created “${copy.name}”.`);
      reload();
    } catch (err) {
      toast('error', errorInfo(err).message);
    }
  };

  const askDelete = (t: Template) => {
    setDeleting({ template: t });
    if (t.usedBy > 0) {
      // Fetch the names of the schedules that use it, so the dialog can list them.
      api<Template & { usedBySchedules: { id: string; name: string }[] }>(`/templates/${t.id}`)
        .then((full) => setDeleting((d) => (d?.template.id === t.id ? { ...d, usedBy: full.usedBySchedules } : d)))
        .catch(() => {});
    }
  };

  const remove = async (detach: boolean) => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/templates/${deleting.template.id}${detach ? '?detach=true' : ''}`, { method: 'DELETE' });
      toast('success', detach
        ? `Deleted “${deleting.template.name}”. Its text was kept in ${plural(deleting.usedBy?.length || deleting.template.usedBy, 'schedule')}.`
        : `Deleted “${deleting.template.name}”.`);
      setDeleting(null);
      reload();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && Array.isArray(err.details)) {
        setDeleting({ ...deleting, usedBy: err.details as { id: string; name: string }[] });
      } else {
        toast('error', errorInfo(err).message);
      }
    } finally {
      setBusy(false);
    }
  };

  const inUse = deleting?.usedBy ?? (deleting && deleting.template.usedBy > 0 ? [] : undefined);

  return (
    <>
      <PageHeader
        title="Message templates"
        description="Save messages once and reuse them in any schedule. Editing a template updates every schedule that uses it."
        actions={<Button variant="primary" onClick={() => setDraft({ id: null, name: '', body: '' })}><Plus className="size-4" aria-hidden /> New template</Button>}
      />

      <div className="relative mb-4 max-w-md">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search templates" aria-label="Search templates" className={cx(inputClass, 'pl-8')} />
      </div>

      {error && <ErrorBanner message={error} />}

      {loading && !data ? (
        <div className="grid gap-3 md:grid-cols-2">{[0, 1].map((i) => <Skeleton key={i} className="h-36" />)}</div>
      ) : shown.length === 0 ? (
        <Card>
          <EmptyState icon={<FileText className="size-6" aria-hidden />}>
            {data?.templates.length ? 'No templates match.' : (
              <>
                <p>No templates yet.</p>
                <button className="font-medium text-green-700 underline dark:text-green-400" onClick={() => setDraft({ id: null, name: '', body: '' })}>Create one</button>
              </>
            )}
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {shown.map((t) => (
            <li key={t.id} className="min-w-0">
              <Card
                className="h-full"
                title={<span className="block truncate">{t.name}</span>}
                action={<Badge tone={t.usedBy ? 'good' : 'neutral'}>{t.usedBy ? `Used by ${plural(t.usedBy, 'schedule')}` : 'Not used'}</Badge>}
              >
                <p className="line-clamp-4 whitespace-pre-wrap break-words text-sm text-slate-700 dark:text-neutral-300">{t.body}</p>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 dark:text-neutral-400">Updated {relativeTime(t.updatedAt)}</span>
                  <div className="flex gap-1">
                    <Button variant="ghost" className="px-2 py-1" onClick={() => setDraft({ id: t.id, name: t.name, body: t.body })}><Pencil className="size-4" aria-hidden /> Edit</Button>
                    <Button variant="ghost" className="px-2 py-1" onClick={() => duplicate(t)} aria-label={`Duplicate ${t.name}`}><Copy className="size-4" aria-hidden /></Button>
                    <Button variant="ghost" className="px-2 py-1 text-red-700 dark:text-red-400" onClick={() => askDelete(t)} aria-label={`Delete ${t.name}`}><Trash2 className="size-4" aria-hidden /></Button>
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <TemplateDialog
        draft={draft}
        onClose={() => setDraft(null)}
        onSaved={(t) => { toast('success', `Saved “${t.name}”.`); setDraft(null); reload(); }}
      />

      <ConfirmDialog
        open={!!deleting}
        title="Delete template?"
        confirmLabel={inUse ? 'Delete and keep text in schedules' : 'Delete'}
        danger
        busy={busy}
        onConfirm={() => remove(!!inUse)}
        onClose={() => setDeleting(null)}
      >
        {inUse ? (
          <>
            <p>“{deleting?.template.name}” is used by {plural(deleting?.template.usedBy ?? inUse.length, 'schedule')}{inUse.length > 0 && ':'}</p>
            {inUse.length > 0 && <ul className="my-2 list-disc pl-5">{inUse.map((s) => <li key={s.id}>{s.name}</li>)}</ul>}
            <p className="mt-2">Those schedules will keep a copy of the current text, so they keep sending the same message.</p>
          </>
        ) : (
          <p>“{deleting?.template.name}” isn't used by any schedule.</p>
        )}
      </ConfirmDialog>
    </>
  );
}
