/** Default task templates. Firestore (collection `templates`) can override these later. */
export interface Template { id: string; label: string; task: string }

export const DEFAULT_TEMPLATES: Template[] = [
  { id: 'reply', label: 'Draft a reply', task: 'Write a warm, professional reply to this message. Answer every question it asks. Keep it under 150 words.' },
  { id: 'summary', label: 'Summarise', task: 'Summarise this text in 3 to 5 short bullet points, keeping who, what and when.' },
  { id: 'referral', label: 'Referral letter', task: 'Turn these notes into a concise, formal referral letter from the clinic to the specialist.' },
  { id: 'plain', label: 'Explain in plain language', task: 'Rewrite this in plain language at a grade 6 reading level, keeping every fact.' },
  { id: 'custom', label: 'Custom task…', task: '' },
];
