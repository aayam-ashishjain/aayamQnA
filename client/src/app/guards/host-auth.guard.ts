import { CanActivateFn, Router } from '@angular/router';
import { inject } from '@angular/core';
import { HostAuthService } from '../services/host-auth.service';

export const hostAuthGuard: CanActivateFn = async () => {
  const auth = inject(HostAuthService);
  const router = inject(Router);

  if (!auth.token()) {
    return router.createUrlTree(['/login']);
  }

  if (!auth.host()) {
    const ok = await auth.restoreSession();
    if (!ok) return router.createUrlTree(['/login']);
  }
  return true;
};
