import { PrismaClient } from '@prisma/client';
import { buildProject, buildUser } from './factories';

// The exclusive-owner check lives in SQL, outside Prisma's schema language.
describe('File ownership (PostgreSQL)', () => {
  const prisma = new PrismaClient();
  let projectId: string;
  let userId: string;
  let createdById: string;
  const image = {
    purpose: 'CONTENT_IMAGE' as const,
    name: 'image.png',
    mimeType: 'image/png',
    size: 42,
  };

  beforeAll(async () => {
    projectId = (await buildProject(prisma)).id;
    userId = (await buildUser(prisma)).id;
    createdById = (await buildUser(prisma)).id;
  });

  afterAll(async () => {
    if (projectId) {
      await prisma.project.deleteMany({ where: { id: projectId } });
    }
    await prisma.user.deleteMany({ where: { id: { in: [userId, createdById].filter(Boolean) } } });
    await prisma.$disconnect();
  });

  it('rejects both missing and conflicting owners', async () => {
    const data = { ...image, path: `projects/${projectId}/invalid/image.png` };
    await expect(prisma.file.create({ data })).rejects.toThrow('File_one_owner');
    await expect(prisma.file.create({ data: { ...data, projectId, userId } })).rejects.toThrow(
      'File_one_owner',
    );
  });

  it('keeps project files when the uploader goes away and personal files when the project goes away', async () => {
    const path = `projects/${projectId}/f1/image.png`;
    const file = await prisma.file.create({ data: { ...image, path, projectId, createdById } });
    expect(file).toMatchObject({ status: 'PENDING', deletedAt: null });
    await expect(prisma.file.create({ data: { ...image, path, projectId } })).rejects.toMatchObject(
      {
        code: 'P2002',
      },
    );
    const avatar = await prisma.file.create({
      data: { ...image, userId, purpose: 'USER_AVATAR', path: `users/${userId}/f2/avatar.png` },
    });
    await prisma.user.delete({ where: { id: createdById } });
    const where = { id: file.id };
    await expect(prisma.file.findUniqueOrThrow({ where })).resolves.toMatchObject({
      projectId,
      createdById: null,
    });
    await prisma.project.delete({ where: { id: projectId } });
    await expect(prisma.file.findUnique({ where })).resolves.toBeNull();
    await expect(prisma.file.findUnique({ where: { id: avatar.id } })).resolves.toEqual(avatar);
  });
});
