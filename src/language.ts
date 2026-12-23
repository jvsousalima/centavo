/** English is what everybody gets until they ask for Portuguese. */
export type Language = 'en' | 'pt';

let now: Language = 'en';
export const language = (): Language => now;
export const speak = (to: Language): void => void (now = to);

/** The two texts stay side by side where they are used, so nobody changes one without seeing the other. */
export const t = <T>(en: T, pt: T): T => (now === 'pt' ? pt : en);

/** Turns the 1,234.56 of English into the 1.234,56 of Portuguese when that is the language in use. */
export const local = (number: string): string => t(number, number.replace(/[.,]/g, (mark) => (mark === '.' ? ',' : '.')));
