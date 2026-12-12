import type { File, Prisma } from '@prisma/client';

// Completion and expiry serialize on the same row, even on different workers.
export async function lockFile(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<File | undefined> {
  const [file] = await tx.$queryRaw<File[]>`SELECT * FROM "File" WHERE id = ${id} FOR UPDATE`;
  return file;
}
