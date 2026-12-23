export function parseLocation(pathname, search = '') {
  if (pathname === '/login') {
    return { route: 'login', matchId: null, tab: null };
  }
  if (pathname === '/signup') {
    return { route: 'signup', matchId: null, tab: null };
  }
  if (pathname === '/profile') {
    return { route: 'profile', matchId: null, tab: null };
  }
  if (pathname === '/admin') {
    return { route: 'admin', matchId: null, tab: null };
  }
  const matchDetailMatch = pathname.match(/^\/matches\/([^/]+)\/?$/);
  if (matchDetailMatch) {
    const params = new URLSearchParams(search);
    return {
      route: 'matchDetail',
      matchId: decodeURIComponent(matchDetailMatch[1]),
      tab: params.get('tab') || 'commentary',
    };
  }
  return { route: 'matches', matchId: null, tab: null };
}

export function routeToPath(route, matchId, tab = null) {
  switch (route) {
    case 'login':
      return '/login';
    case 'signup':
      return '/signup';
    case 'profile':
      return '/profile';
    case 'admin':
      return '/admin';
    case 'matchDetail': {
      const base = `/matches/${encodeURIComponent(matchId)}`;
      return tab && tab !== 'commentary'
        ? `${base}?tab=${encodeURIComponent(tab)}`
        : base;
    }
    case 'matches':
    default:
      return '/matches';
  }
}

export function resolvePostAuthTarget(pendingRedirect) {
  if (pendingRedirect?.route === 'matchDetail' && pendingRedirect.matchId) {
    return {
      route: 'matchDetail',
      matchId: pendingRedirect.matchId,
      tab: pendingRedirect.tab || 'commentary',
    };
  }
  return { route: 'matches', matchId: null, tab: null };
}
