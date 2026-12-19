import { useState } from 'react';
import { useNavigate } from 'react-router';
import { CalendarPlus, Save } from 'lucide-react';
import { useGeneralSettings } from '../hooks/useApiData';
import { Button, Card, PageHeader } from '../components/ui';
import { MessageEditor } from '../components/MessageEditor';
import { TemplateDialog } from './Templates';
import { useToast } from '../components/Toast';
import type { SchedulePrefill } from './ScheduleEditor';

const DRAFT_KEY = 'wabot.messageDraft';

/** Write a message with live preview, then schedule it or save it as a template. */
export function CreateMessage() {
  const [text, setText] = useState(() => sessionStorage.getItem(DRAFT_KEY) ?? '');
  const [saveAs, setSaveAs] = useState<{ id: null; name: string; body: string } | null>(null);
  const settings = useGeneralSettings();
  const navigate = useNavigate();
  const toast = useToast();

  const update = (v: string) => {
    setText(v);
    sessionStorage.setItem(DRAFT_KEY, v);
  };
  const empty = !text.trim();

  return (
    <>
      <PageHeader
        title="Create message"
        description="Write a message, check exactly how it will look, then schedule it or save it as a template."
      />
      <Card>
        <MessageEditor value={text} onChange={update} maxLength={settings?.limits.messageLength} autoFocus timezone={settings?.timezone} />
        <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600 dark:bg-neutral-950 dark:text-neutral-400">
          <p className="font-medium text-slate-700 dark:text-neutral-300">Tips</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            <li>Placeholders like <code>{'{weekday}'}</code> and <code>{'{group_name}'}</code> are filled in when the message is sent, for each group.</li>
            <li>Type emoji shortcodes such as <code>:soccer:</code> or <code>:tada:</code>, or paste emoji directly.</li>
            <li>Use <code>{'{{'}</code> and <code>{'}}'}</code> if you need literal braces.</li>
          </ul>
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button disabled={empty} onClick={() => setSaveAs({ id: null, name: '', body: text })}>
            <Save className="size-4" aria-hidden /> Save as template
          </Button>
          <Button variant="primary" disabled={empty} onClick={() => navigate('/schedules/new', { state: { messages: [text] } satisfies SchedulePrefill })}>
            <CalendarPlus className="size-4" aria-hidden /> Schedule this message
          </Button>
        </div>
      </Card>

      <TemplateDialog
        draft={saveAs}
        onClose={() => setSaveAs(null)}
        onSaved={(t) => { setSaveAs(null); toast('success', `Saved template “${t.name}”.`); }}
      />
    </>
  );
}
