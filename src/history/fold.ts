// Shared by the history and document workers without importing the chat client.
export const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
