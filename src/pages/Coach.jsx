import { SuggestedActions, YourRules } from '../components/CoachCard';
import { PageHeader } from '../components/ui';
import { useDashboard } from '../lib/dashboardContext';
import { card } from '../lib/format';
import { useTitle } from '../lib/router';

export default function Coach() {
  useTitle('Coach');
  const d = useDashboard();
  return (
    <div className="space-y-6">
      <PageHeader title="Coach" sample={d.isSample} subtitle="Rules add a short pause to Buy anyway when your own history says it helps. They never block Wait 24 hours." />
      <YourRules uid={d.uid} rules={d.settings.rules ?? []} checkin={d.settings.checkin} readOnly={d.isSample} />
      <section aria-label="Suggested rules" className={`${card} p-4 sm:p-6`}>
        <SuggestedActions uid={d.uid} history={d.history} rules={d.settings.rules ?? []} rulesLoading={d.settings.loading} now={d.now} readOnly={d.isSample} />
      </section>
    </div>
  );
}
