import { Routes } from '@angular/router';
import { hostAuthGuard } from './guards/host-auth.guard';
import { HostLoginComponent } from './components/host-login.component';
import { HostDashboardComponent } from './components/host-dashboard.component';
import { HostConsoleComponent } from './components/host-console.component';
import { ParticipantRoomComponent } from './components/participant-room.component';
import { PresentViewComponent } from './components/present-view.component';

export const routes: Routes = [
  { path: 'login', component: HostLoginComponent },
  { path: 'dashboard', component: HostDashboardComponent, canActivate: [hostAuthGuard] },
  { path: 'host/:code', component: HostConsoleComponent, canActivate: [hostAuthGuard] },
  { path: 'present/:code', component: PresentViewComponent },
  { path: 'join/:code', component: ParticipantRoomComponent },
  { path: 'join', component: ParticipantRoomComponent },
  { path: '', redirectTo: 'join', pathMatch: 'full' },
  { path: '**', redirectTo: 'join' }
];
