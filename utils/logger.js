// Simple logger utility

export const info = (message) => {
  console.log(`[INFO] ${message}`);
};

export const warn = (message) => {
  console.warn(`[WARNING] ${message}`);
};

export const error = (message, err) => {
  console.error(`[ERROR] ${message}`, err || '');
};

// No default export
