/** Where this site is served from: empty at the root of its address, or e.g. `/kit/demo`. */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export const REPOSITORY = 'https://github.com/talhanayyar98/multimodal-study-kit';

/** The notebook that analyses a recording, opened in Google Colab: nothing to install. */
export const COLAB =
  'https://colab.research.google.com/github/talhanayyar98/multimodal-study-kit/blob/main/notebooks/analyse-a-recording.ipynb';
