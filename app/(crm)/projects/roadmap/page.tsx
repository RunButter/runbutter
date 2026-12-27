'use client';

import { useEffect, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import { Loader2 } from 'lucide-react';
import { loadRoadmap, type RoadmapProject } from '@/lib/crm/data';
import RoadmapTimeline from '@/components/crm/RoadmapTimeline';
import DataBadge from '@/components/ui/DataBadge';
import AppLoading from '@/components/ui/AppLoading';
import { NavIcon } from '@/components/dashboard/PageHeader';

// Must stay in step with PRIORITY_COLOR in components/crm/RoadmapTimeline.tsx.
const PRIORITY: [string, string][] = [
  ['Urgent', 'hsl(var(--danger))'], ['High', 'hsl(var(--warning))'],
  ['Medium', 'hsl(var(--accent))'], ['Low', 'hsl(var(--text-tertiary))'],
];

export default function RoadmapPage() {
  const { ready, authenticated, user } = usePrivy();
  const privy = authenticated && user ? user.id : null;
  const [projects, setProjects] = useState<RoadmapProject[] | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (!ready) return;
    loadRoadmap(privy).then((r) => { setProjects(r.projects); setLive(r.live); });
  }, [ready, privy]);

  return (
    <>
      <header className="h-16 shrink-0 flex items-center gap-3 px-6 2xl:px-8 page-head">
        <h1 className="text-md font-medium text-primary inline-flex items-center gap-2"><NavIcon />Roadmap</h1>
        <DataBadge live={live} />
        <div className="ml-auto hidden sm:flex items-center gap-3 text-2xs font-semibold">
          {PRIORITY.map(([label, color]) => (
            <span key={label} className="inline-flex items-center gap-1.5 text-secondary">
              <span className="w-2 h-2 rounded-full" style={{ background: color }} /> {label}
            </span>
          ))}
        </div>
      </header>

      <div className="flex-1 overflow-auto page-pad">
        {!projects ? (
          <AppLoading />
        ) : projects.length === 0 ? (
          <div className="h-40 flex items-center justify-center text-sm text-tertiary">No projects yet. Create one to see it on the roadmap.</div>
        ) : (
          <div className="max-w-6xl card-surface overflow-x-auto">
            <RoadmapTimeline projects={projects} />
          </div>
        )}
      </div>
    </>
  );
}
