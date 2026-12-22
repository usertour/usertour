import { hasPendingUploads } from '@/hooks/use-pending-uploads';
import { type StartImageUploadOptions, startImageUpload } from '../start-image-upload';

const PREVIEW_URL = 'blob:http://localhost/preview';
const PUBLISHED_URL = 'https://assets.example.com/projects/p1/f1.png';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const setup = () => {
  const upload = deferred<string>();
  const preload = deferred<boolean>();
  const calls: string[] = [];
  const options = {
    upload: jest.fn((_file: File, _signal: AbortSignal) => upload.promise),
    preload: jest.fn((_url: string) => preload.promise),
    onPreview: jest.fn((url: string | undefined) => {
      calls.push(`preview:${url}`);
    }),
    onUploaded: jest.fn((url: string, preloaded: boolean) => {
      calls.push(`uploaded:${url}:${preloaded}`);
    }),
    onError: jest.fn((_error: unknown) => {
      calls.push('error');
    }),
  } satisfies StartImageUploadOptions;
  const file = new File(['png'], 'logo.png', { type: 'image/png' });
  return { upload, preload, calls, options, file };
};

describe('startImageUpload', () => {
  let revoke: jest.SpyInstance;

  beforeEach(() => {
    jest.spyOn(URL, 'createObjectURL').mockReturnValue(PREVIEW_URL);
    revoke = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows the preview, then hands over the published URL once it has loaded', async () => {
    const { upload, preload, calls, options, file } = setup();

    startImageUpload(file, options);
    expect(calls).toEqual([`preview:${PREVIEW_URL}`]);
    expect(hasPendingUploads()).toBe(true);

    upload.resolve(PUBLISHED_URL);
    await flush();
    expect(options.preload).toHaveBeenCalledWith(PUBLISHED_URL);
    expect(options.onUploaded).not.toHaveBeenCalled();
    expect(hasPendingUploads()).toBe(true);

    preload.resolve(true);
    await flush();
    expect(calls).toEqual([
      `preview:${PREVIEW_URL}`,
      `uploaded:${PUBLISHED_URL}:true`,
      'preview:undefined',
    ]);
    expect(options.onUploaded).toHaveBeenCalledTimes(1);
    expect(options.onUploaded).toHaveBeenCalledWith(PUBLISHED_URL, true);
    expect(revoke).toHaveBeenCalledWith(PREVIEW_URL);
    expect(hasPendingUploads()).toBe(false);
  });

  it('passes preloaded=false when image preload times out or fails', async () => {
    const { upload, preload, options, file } = setup();

    startImageUpload(file, options);
    upload.resolve(PUBLISHED_URL);
    await flush();
    preload.resolve(false);
    await flush();

    expect(options.onUploaded).toHaveBeenCalledWith(PUBLISHED_URL, false);
    expect(hasPendingUploads()).toBe(false);
  });

  it('reports a failed upload and clears the preview without saving anything', async () => {
    const { upload, calls, options, file } = setup();
    const error = new Error('network');

    startImageUpload(file, options);
    upload.reject(error);
    await flush();

    expect(options.onError).toHaveBeenCalledWith(error);
    expect(options.onUploaded).not.toHaveBeenCalled();
    expect(options.preload).not.toHaveBeenCalled();
    expect(calls).toEqual([`preview:${PREVIEW_URL}`, 'error', 'preview:undefined']);
    expect(revoke).toHaveBeenCalledWith(PREVIEW_URL);
    expect(hasPendingUploads()).toBe(false);
  });

  it('stops on abort: releases at once and calls nothing back afterwards', async () => {
    const { upload, calls, options, file } = setup();

    const { abort } = startImageUpload(file, options);
    const signal = options.upload.mock.calls[0][1];
    abort();

    expect(signal.aborted).toBe(true);
    expect(hasPendingUploads()).toBe(false);
    expect(revoke).toHaveBeenCalledWith(PREVIEW_URL);

    upload.reject(new DOMException('aborted', 'AbortError'));
    await flush();
    expect(calls).toEqual([`preview:${PREVIEW_URL}`]);
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('drops the published URL when aborted while it preloads', async () => {
    const { upload, preload, calls, options, file } = setup();

    const { abort } = startImageUpload(file, options);
    upload.resolve(PUBLISHED_URL);
    await flush();
    abort();
    preload.resolve(true);
    await flush();

    expect(options.onUploaded).not.toHaveBeenCalled();
    expect(calls).toEqual([`preview:${PREVIEW_URL}`]);
    expect(hasPendingUploads()).toBe(false);
  });

  it('counts each running upload until it settles', async () => {
    const first = setup();
    const second = setup();

    startImageUpload(first.file, first.options);
    const { abort } = startImageUpload(second.file, second.options);
    first.upload.resolve(PUBLISHED_URL);
    first.preload.resolve(true);
    await flush();
    expect(hasPendingUploads()).toBe(true);

    abort();
    expect(hasPendingUploads()).toBe(false);
  });
});
