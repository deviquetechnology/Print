const { HttpError } = require('./http');

// validate(schema, 'body' | 'query' | 'params')
const validate = (schema, where = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[where] ?? {});
  if (!result.success) {
    const first = result.error.issues[0];
    const field = first.path.join('.') || where;
    return next(new HttpError(400, `${field}: ${first.message}`, 'VALIDATION_ERROR', result.error.issues));
  }
  if (where === 'query') req.validatedQuery = result.data;
  else req[where] = result.data;
  return next();
};

module.exports = { validate };
