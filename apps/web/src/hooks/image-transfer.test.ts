import { transferImage } from './image-transfer';
import { hasPendingUploads, startPreview } from './pending-uploads';

const file = { name: 'photo.png', type: 'image/png', size: 123 } as File;
const options = () => ({
  purpose: 'CONTENT_IMAGE' as const,
  projectId: 'project',
  mode: 'managed',
  failureMessage: 'Upload failed',
  createPresignedUrl: jest.fn().mockResolvedValue({ signedUrl: 'legacy', cdnUrl: 'public' }),
  createFileUpload: jest.fn().mockResolvedValue({ id: 'photo', signedUrl: 'temporary' }),
  completeFileUpload: jest.fn().mockResolvedValue({ id: 'photo', url: 'final' }),
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('image upload', () => {
  it('PUTs the original file once and returns only the confirmed URL and ID', async () => {
    const actions = options();
    const put = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true } as Response);
    await expect(transferImage(file, actions)).resolves.toEqual({ url: 'final', fileId: 'photo' });
    expect(actions.createFileUpload).toHaveBeenCalledWith({
      fileName: 'photo.png',
      mimeType: 'image/png',
      size: 123,
      projectId: 'project',
      purpose: 'CONTENT_IMAGE',
    });
    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith(
      'temporary',
      expect.objectContaining({
        method: 'PUT',
        body: file,
        headers: { 'Content-Type': 'image/png' },
      }),
    );
    expect(actions.completeFileUpload).toHaveBeenCalledWith('photo');
    expect(actions.createPresignedUrl).not.toHaveBeenCalled();
  });

  it('never confirms a failed PUT or switches to legacy or inline uploads', async () => {
    const actions = options();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false } as Response);
    await expect(transferImage(file, actions)).rejects.toThrow('Upload failed');
    expect(actions.completeFileUpload).not.toHaveBeenCalled();
    expect(actions.createPresignedUrl).not.toHaveBeenCalled();
  });

  it('rejects a mismatched confirmation and a configured legacy signing error', async () => {
    const actions = options();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true } as Response);
    actions.completeFileUpload.mockResolvedValue({ id: 'different', url: 'final' });
    await expect(transferImage(file, actions)).rejects.toThrow('Upload failed');
    actions.createPresignedUrl.mockRejectedValue(new Error('denied'));
    await expect(transferImage(file, { ...actions, mode: 'legacy' })).rejects.toThrow('denied');
  });

  it('keeps the legacy URL-only path and never guesses an unknown storage mode', async () => {
    const actions = options();
    const put = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true } as Response);
    await expect(transferImage(file, { ...actions, mode: 'legacy' })).resolves.toEqual({
      url: 'public',
    });
    await expect(transferImage(file, { ...actions, mode: undefined })).rejects.toThrow(
      'Upload failed',
    );
    await expect(transferImage({ ...file, type: 'image/svg+xml' }, actions)).rejects.toThrow(
      'Upload failed',
    );
    expect(put).toHaveBeenCalledTimes(1);
    expect(actions.createFileUpload).not.toHaveBeenCalled();
  });

  it('tracks concurrent previews by content and discards a superseded request before PUT', async () => {
    jest
      .spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:first')
      .mockReturnValueOnce('blob:second');
    const revoke = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const put = jest.spyOn(globalThis, 'fetch');
    const first = startPreview(file, 'draft');
    const second = startPreview(file, 'draft');
    const request = transferImage(file, options(), first.signal);
    first.dispose();
    first.dispose();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(put).not.toHaveBeenCalled();
    expect(hasPendingUploads('draft')).toBe(true);
    expect(hasPendingUploads('other')).toBe(false);
    second.dispose();
    expect(hasPendingUploads('draft')).toBe(false);
    expect(revoke.mock.calls).toEqual([['blob:first'], ['blob:second']]);
  });
});
