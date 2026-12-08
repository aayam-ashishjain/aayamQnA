import { Component, Input } from '@angular/core';
import { BRAND } from '../brand.config';

@Component({
  selector: 'app-brand-footer',
  standalone: true,
  template: `
    <footer class="sp-footer" [class.dark]="dark" [class.compact]="compact">
      <div class="sp-footer-inner">
        <span class="sp-foot-brand">
          <span class="sp-foot-dot"></span>
          <strong>{{ brand.productName }}</strong>
        </span>
        <span class="sp-foot-sep">·</span>
        <span class="sp-foot-copy">{{ brand.copyrightLine }}</span>
      </div>
    </footer>
  `,
  styles: [`
    .sp-footer {
      width: 100%;
      padding: 1.35rem 1rem 1.75rem;
      text-align: center;
      color: #64748b;
      font-size: 0.8rem;
    }
    .sp-footer.compact { padding: 0.65rem 1rem; font-size: 0.74rem; }
    .sp-footer.dark { color: #94a3b8; }
    .sp-footer-inner {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: 0.45rem;
      padding: 0.4rem 0.9rem;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.04);
    }
    .sp-footer.dark .sp-footer-inner {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .sp-foot-brand { display: inline-flex; align-items: center; gap: 0.35rem; color: #0f172a; }
    .sp-footer.dark .sp-foot-brand { color: #f8fafc; }
    .sp-foot-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: linear-gradient(135deg, #2563eb, #06b6d4);
    }
    .sp-foot-sep { opacity: 0.5; }
    .sp-foot-copy { font-weight: 500; }
  `]
})
export class BrandFooterComponent {
  @Input() dark = false;
  @Input() compact = false;
  readonly brand = BRAND;
}
