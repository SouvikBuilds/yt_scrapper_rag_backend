import ApiError from "../utils/ApiError.js";

// Express 5 forwards errors thrown (or rejected) from async handlers here automatically,
// so controllers just `throw` — no next(err) needed.
// NOTE: the 4-argument signature is required: Express only treats a middleware as an
// error handler if it declares 4 params. `_next` is never called.
// eslint-disable-next-line no-unused-vars
const errorHandler = async (err, req, res, _next) => {
  let error = err;

  if (!(error instanceof ApiError)) {
    // Errors raised by Express/body-parser (e.g. malformed JSON) carry a status
    const statusCode = error.statusCode || error.status || 500;
    const message =
      statusCode < 500 && error.message
        ? error.message
        : "Internal Server Error";
    error = new ApiError(statusCode, message, error.errors || [], err.stack);
  }

  if (error.statusCode >= 500) {
    console.error(`[${req.method} ${req.originalUrl}]`, err);
  }

  const response = {
    statusCode: error.statusCode,
    data: null,
    message: error.message,
    success: false,
    errors: error.errors,
    ...(process.env.NODE_ENV !== "production" && { stack: error.stack }),
  };

  if (res.headersSent) return;
  return res.status(error.statusCode).json(response);
};

export default errorHandler;
