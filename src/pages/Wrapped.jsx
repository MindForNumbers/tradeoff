import WrappedCard from '../components/WrappedCard';
import { PageHeader } from '../components/ui';
import { useDashboard } from '../lib/dashboardContext';
import { useTitle } from '../lib/router';

export default function Wrapped() {
  useTitle('Wrapped');
  const d = useDashboard();
  return (
    <div>
      <PageHeader title="Wrapped" sample={d.isSample} subtitle="Your week or month in checkouts, written on this device when Gemini Nano is available." />
      <WrappedCard uid={d.uid} history={d.history} now={d.now} sample={d.isSample} />
    </div>
  );
}
