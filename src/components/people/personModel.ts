export interface Person { name: string; phone: string; email: string; nationalId: string }
export interface LinkState { existingUid?: string; confirmLinkExisting: boolean; blocked?: string }
export const emptyPerson = (): Person => ({ name: '', phone: '', email: '', nationalId: '' });
export const personValid = (p: Person) => p.name.trim().length > 1 && /^\+?\d{9,13}$/.test(p.phone.replace(/\s/g, '')) && /.+@.+\..+/.test(p.email) && p.nationalId.trim().length >= 6;
