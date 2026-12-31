import { useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PublicGallery } from './components/PublicGallery';
import { AdminStudio } from './components/admin/AdminStudio';
import { parseAppRoute, type AdminSection } from './lib/profileHelpers';

function readCurrentRoute(): { isAdmin: boolean; section: AdminSection } {
  if (typeof window === 'undefined') {
    return { isAdmin: false, section: 'photos' };
  }
  return parseAppRoute(window.location.pathname, window.location.hash);
}

export default function App() {
  const [route, setRoute] = useState(readCurrentRoute);

  useEffect(() => {
    const syncRoute = () => setRoute(readCurrentRoute());
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  return (
    <ErrorBoundary>
      {route.isAdmin ? <AdminStudio initialSection={route.section} /> : <PublicGallery />}
    </ErrorBoundary>
  );
}
