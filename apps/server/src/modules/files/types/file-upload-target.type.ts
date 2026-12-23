/** Where the browser PUTs the bytes before calling completeFileUpload(fileId). */
export type FileUploadTarget = {
  fileId: string;
  uploadUrl: string;
};
