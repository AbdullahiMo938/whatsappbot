import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { ArrowDown, ArrowUp, FileText, MessageSquarePlus, Save, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { errorInfo } from '../lib/errors';
import type { Schedule, ScheduleInput, ScheduleMessage, Template } from '../lib/types';
import { useApiData, useGeneralSettings } from '../hooks/useApiData';
import { Badge, Button, Card, ErrorBanner, PageHeader, Skeleton } from '../components/ui';
import { Field, Select, TextInput, Toggle } from '../components/form';
import { GroupPicker } from '../components/GroupPicker';
import { MessageEditor, TemplatePreview } from '../components/MessageEditor';
import { defaultWhen, RecurrenceEditor, toRecurrence, whenFromSchedule, type WhenState } from '../components/RecurrenceEditor';
import { useToast } from '../components/Toast';

type Item = { key: number; kind: 'text'; text: string } | { key: number; kind: 'template'; templateId: number | null };

/** Optional prefill passed via navigation state (from Create Message or Groups). */
export interface SchedulePrefill { messages?: ScheduleMessage[]; groupIds?: string[] }

let nextKey = 1;
const toItems = (messages: ScheduleMessage[]): Item[] =>
  messages.map((m) => (typeof m === 'string' ? { key: nextKey++, kind: 'text', text: m } : { key: nextKey++, kind: 'template', templateId: m.templateId }));

interface FormState { name: string; enabled: boolean; when: WhenState; groupIds: string[]; items: Item[] }

function initialState(prefill?: SchedulePrefill | null): FormState {
  return {
    name: '',
    enabled: true,
    when: defaultWhen(),
    groupIds: prefill?.groupIds ?? [],
    items: prefill?.messages?.length ? toItems(prefill.messages) : [{ key: nextKey++, kind: 'text', text: '' }],
  };
}

function fromSchedule(s: Schedule): FormState {
  return {
    name: s.name,
    enabled: s.status !== 'paused',
    when: whenFromSchedule(s.recurrence, { timezone: s.timezone, startsAt: s.startsAt, endsAt: s.endsAt }),
    groupIds: s.groupIds,
    items: toItems(s.messages),
  };
}

export function ScheduleEditor() {
  const { id } = useParams();
  const editing = !!id;
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const settings = useGeneralSettings();
  const limits = settings?.limits ?? { name: 100, groups: 50, messages: 10, messageLength: 4096 };

  const existing = useApiData<Schedule>(editing ? `/schedules/${encodeURIComponent(id!)}` : null);
  const templates = useApiData<{ templates: Template[] }>('/templates');
  const [form, setForm] = useState<FormState>(() => initialState(location.state as SchedulePrefill | null));
  const initial = useRef(JSON.stringify(form));
  const [loaded, setLoaded] = useState(!editing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; details: string[] } | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (existing.data && !loaded) {
      const f = fromSchedule(existing.data);
      setForm(f);
      initial.current = JSON.stringify(f);
      setLoaded(true);
    }
  }, [existing.data, loaded]);

  const dirty = JSON.stringify(form) !== initial.current;
  useEffect(() => {
    if (!dirty || saving) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving]);

  const set = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }));
  const setItem = (key: number, item: Item) => set({ items: form.items.map((i) => (i.key === key ? item : i)) });
  const move = (idx: number, by: number) => {
    const items = [...form.items];
    const [it] = items.splice(idx, 1);
    items.splice(idx + by, 0, it);
    set({ items });
  };

  const templateList = templates.data?.templates ?? [];
  const templateById = useMemo(() => new Map(templateList.map((t) => [t.id, t])), [templateList]);

  // Client-side checks for the obvious; the API validates everything else.
  const problems: string[] = [];
  if (form.groupIds.length === 0) problems.push('Pick at least one group.');
  if (form.items.length === 0) problems.push('Add at least one message.');
  if (form.items.some((i) => (i.kind === 'text' ? !i.text.trim() : i.templateId == null))) problems.push('Fill in or remove empty messages.');
  if (form.when.type === 'weekly' && form.when.days.length === 0) problems.push('Pick at least one day of the week.');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (problems.length) { setError({ message: problems.length > 1 ? 'Please fix the following:' : problems[0], details: problems.length > 1 ? problems : [] }); return; }
    const once = form.when.type === 'once';
    const body: ScheduleInput = {
      name: form.name.trim(),
      enabled: form.enabled,
      recurrence: toRecurrence(form.when),
      timezone: form.when.timezone || null,
      startsAt: once ? null : form.when.startsAt || null,
      endsAt: once ? null : form.when.endsAt || null,
      groupIds: form.groupIds,
      messages: form.items.map((i) => (i.kind === 'text' ? i.text : { templateId: i.templateId! })),
    };
    setSaving(true);
    setError(null);
    try {
      const res = await api<{ schedule: Schedule; warnings: string[] }>(editing ? `/schedules/${encodeURIComponent(id!)}` : '/schedules', {
        method: editing ? 'PATCH' : 'POST',
        json: body,
      });
      initial.current = JSON.stringify(form);
      toast('success', `${editing ? 'Saved' : 'Created'} “${res.schedule.name}”.`);
      if (res.warnings.length) toast('warning', 'Check these groups:', res.warnings);
      navigate('/schedules');
    } catch (err) {
      setError(errorInfo(err));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  if (editing && existing.error) {
    return (
      <>
        <PageHeader title="Edit schedule" />
        <ErrorBanner message={existing.error} />
        <Link to="/schedules" className="text-sm text-green-700 underline dark:text-green-400">Back to all schedules</Link>
      </>
    );
  }
  if (!loaded) {
    return <><PageHeader title="Edit schedule" /><div className="space-y-4"><Skeleton className="h-32" /><Skeleton className="h-64" /></div></>;
  }

  const firstGroup = form.groupIds[0];
  const tz = form.when.timezone || settings?.timezone;

  return (
    <form onSubmit={submit} noValidate>
      <PageHeader
        title={editing ? 'Edit schedule' : 'Create schedule'}
        description={editing ? existing.data?.description : 'Choose when to send, which groups receive it, and what to say.'}
        actions={editing && existing.data ? <Badge tone={existing.data.status === 'active' ? 'good' : 'neutral'}>{existing.data.status === 'active' ? 'Active' : existing.data.status === 'paused' ? 'Paused' : 'Completed'}</Badge> : undefined}
      />

      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-red-600/20 bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-300">
          <p>{error.message}</p>
          {error.details.length > 0 && <ul className="mt-1 list-disc pl-5">{error.details.map((d) => <li key={d}>{d}</li>)}</ul>}
        </div>
      )}

      <div className="space-y-4">
        <Card title="1. Details">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" hint="Optional. Leave blank to name it after when it runs.">
              {(p) => <TextInput {...p} value={form.name} maxLength={limits.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Football reminder" />}
            </Field>
            <div className="sm:pt-6">
              <Toggle
                checked={form.enabled}
                onChange={(enabled) => set({ enabled })}
                label={form.enabled ? 'Active' : 'Paused'}
                description={form.enabled ? 'Messages are sent on schedule.' : 'Saved, but nothing is sent until you resume it.'}
              />
            </div>
          </div>
        </Card>

        <Card title="2. When">
          <RecurrenceEditor value={form.when} onChange={(when) => set({ when })} defaultTimezone={settings?.timezone} />
          {settings && (
            <p className="mt-3 text-xs text-slate-500 dark:text-neutral-400">
              To protect your number, schedules can't run more often than every {settings.minIntervalMinutes} minutes, and the bot waits {settings.sendDelaySeconds}s between messages.
            </p>
          )}
        </Card>

        <Card title="3. Groups">
          <GroupPicker value={form.groupIds} onChange={(groupIds) => set({ groupIds })} max={limits.groups} />
          {touched && form.groupIds.length === 0 && <p className="mt-2 text-xs text-red-700 dark:text-red-400">Pick at least one group.</p>}
          <p className="mt-2 text-xs text-slate-500 dark:text-neutral-400">Only message groups whose members expect these messages.</p>
        </Card>

        <Card title="4. Messages" action={<span className="text-xs text-slate-500 dark:text-neutral-400">{form.items.length}/{limits.messages} · sent in this order</span>}>
          <ol className="space-y-4">
            {form.items.map((item, idx) => (
              <li key={item.key} className="rounded-lg border border-black/10 p-3 dark:border-white/10">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">Message {idx + 1}{item.kind === 'template' && <span className="font-normal text-slate-500"> · from a template</span>}</p>
                  <div className="flex items-center gap-1">
                    <Button type="button" variant="ghost" className="px-2 py-1" disabled={idx === 0} onClick={() => move(idx, -1)} aria-label={`Move message ${idx + 1} up`}><ArrowUp className="size-4" /></Button>
                    <Button type="button" variant="ghost" className="px-2 py-1" disabled={idx === form.items.length - 1} onClick={() => move(idx, 1)} aria-label={`Move message ${idx + 1} down`}><ArrowDown className="size-4" /></Button>
                    <Button type="button" variant="ghost" className="px-2 py-1 text-red-700 dark:text-red-400" disabled={form.items.length === 1} onClick={() => set({ items: form.items.filter((i) => i.key !== item.key) })} aria-label={`Remove message ${idx + 1}`}><Trash2 className="size-4" /></Button>
                  </div>
                </div>
                {item.kind === 'text' ? (
                  <MessageEditor
                    label={`Message ${idx + 1}`}
                    value={item.text}
                    onChange={(text) => setItem(item.key, { ...item, text })}
                    groupId={firstGroup}
                    timezone={tz}
                    scheduleName={form.name || undefined}
                    maxLength={limits.messageLength}
                  />
                ) : (
                  <div className="grid gap-3 md:grid-cols-2">
                    <Field label="Template" hint={<>Edits to the template apply here too. <Link to="/messages/templates" className="underline">Manage templates</Link></>}>
                      {(p) => (
                        <Select {...p} value={item.templateId ?? ''} onChange={(e) => setItem(item.key, { ...item, templateId: e.target.value ? Number(e.target.value) : null })}>
                          <option value="">Choose a template…</option>
                          {templateList.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                          {item.templateId != null && !templateById.has(item.templateId) && <option value={item.templateId}>Missing template #{item.templateId}</option>}
                        </Select>
                      )}
                    </Field>
                    <div className="min-w-0">
                      <p className="mb-1 text-xs font-medium text-slate-500 dark:text-neutral-400">Preview</p>
                      <div className="rounded-lg bg-[#efeae2] p-3 dark:bg-[#0b141a]">
                        {item.templateId != null && templateById.get(item.templateId)
                          ? <TemplatePreview templateId={item.templateId} groupId={firstGroup} timezone={tz} scheduleName={form.name || undefined} />
                          : <p className="text-xs text-slate-500 dark:text-neutral-400">Pick a template to see its text.</p>}
                      </div>
                      {item.templateId != null && templateById.get(item.templateId) && (
                        <button type="button" className="mt-1 text-xs text-green-700 underline dark:text-green-400" onClick={() => setItem(item.key, { key: item.key, kind: 'text', text: templateById.get(item.templateId!)!.body })}>
                          Copy into this schedule instead (unlinks it)
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" disabled={form.items.length >= limits.messages} onClick={() => set({ items: [...form.items, { key: nextKey++, kind: 'text', text: '' }] })}>
              <MessageSquarePlus className="size-4" aria-hidden /> Add message
            </Button>
            <Button type="button" disabled={form.items.length >= limits.messages || templateList.length === 0} onClick={() => set({ items: [...form.items, { key: nextKey++, kind: 'template', templateId: null }] })} title={templateList.length === 0 ? 'No templates saved yet' : undefined}>
              <FileText className="size-4" aria-hidden /> Add from template
            </Button>
          </div>
        </Card>
      </div>

      <div className="sticky bottom-0 z-10 -mx-4 mt-6 flex items-center justify-end gap-2 border-t border-black/10 bg-slate-50/90 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 dark:border-white/10 dark:bg-neutral-950/90">
        {dirty && <span className="mr-auto text-xs text-slate-500 dark:text-neutral-400">Unsaved changes</span>}
        <Button type="button" onClick={() => navigate(-1)} disabled={saving}>Cancel</Button>
        <Button type="submit" variant="primary" busy={saving}>
          {!saving && <Save className="size-4" aria-hidden />}{editing ? 'Save changes' : 'Create schedule'}
        </Button>
      </div>
    </form>
  );
}
