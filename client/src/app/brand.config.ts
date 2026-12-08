export const BRAND = {
  productName: 'StagePulse',
  tagline: 'Live Q&A, Polls & Hands-Free Auto-Quiz',
  companyName: 'Aayam Design and Solutions',
  copyrightYear: 2026,
  get copyrightLine(): string {
    return `© ${this.copyrightYear} ${this.companyName}. All rights reserved.`;
  }
} as const;
