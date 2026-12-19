import { Construction } from 'lucide-react';
import { Card, PageHeader } from '../components/ui';

/** Placeholder for pages delivered by later milestones. */
export function ComingSoon({ title, milestone, description }: { title: string; milestone: number; description: string }) {
  return (
    <>
      <PageHeader title={title} />
      <Card>
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <Construction className="size-8 text-slate-400" aria-hidden />
          <p className="max-w-md text-sm text-slate-600 dark:text-neutral-400">{description}</p>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Coming in milestone {milestone}</p>
        </div>
      </Card>
    </>
  );
}
