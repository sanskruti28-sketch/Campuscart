import mongoose, { Schema } from 'mongoose';
import './modules/auth/models.js';
import './modules/listings/models.js';
import './modules/listings/media.js';
import './modules/orders/models.js';
import './modules/payments/models.js';
import './modules/messaging/models.js';
import './modules/admin/models.js';

const schema = (fields) =>
  new Schema(fields, { timestamps: true, strict: 'throw', autoIndex: false, autoCreate: false });
const category = schema({
  slug: { type: String, required: true },
  name: String,
  enabled: Boolean,
  sortOrder: Number,
  eligibilityVersion: { type: Number, default: 0 },
});
category.index({ slug: 1 }, { unique: true, name: 'category_slug' });
category.index({ enabled: 1, sortOrder: 1 }, { name: 'category_enabled_order' });
export const Category = mongoose.model('Category', category);
export const Migration = mongoose.model('Migration', schema({ _id: String }));
const outbox = schema({
  eventKey: String,
  type: String,
  payload: Schema.Types.Mixed,
  state: String,
  attemptCount: Number,
  nextAttemptAt: Date,
  leaseUntil: Date,
  leaseToken: String,
  lastErrorCode: String,
});
outbox.index({ eventKey: 1 }, { unique: true, name: 'unique_outbox_event' });
outbox.index({ state: 1, nextAttemptAt: 1, leaseUntil: 1 }, { name: 'due_outbox' });
export const Outbox = mongoose.model('Outbox', outbox, 'outbox_events');
export async function connect(config) {
  await mongoose.connect(config.uri, {
    dbName: config.name,
    serverSelectionTimeoutMS: 5000,
    autoIndex: false,
    autoCreate: false,
  });
  if (!(await mongoose.connection.db.admin().command({ hello: 1 })).setName)
    throw Error('Replica set required');
}
export async function migrate() {
  for (const model of Object.values(mongoose.models)) {
    await model.createCollection();
    await model.createIndexes();
  }
  await mongoose.connection.transaction(async (session) => {
    for (const [sortOrder, name] of ['Books', 'Electronics', 'Stationery', 'Other'].entries()) {
      await Category.updateOne(
        { slug: name.toLowerCase() },
        { $setOnInsert: { name, enabled: true, sortOrder } },
        { upsert: true, session },
      );
    }
    await Migration.updateOne(
      { _id: '001-foundation' },
      { $setOnInsert: { _id: '001-foundation' } },
      { upsert: true, session },
    );
    await Migration.updateOne(
      { _id: '002-indexes' },
      { $setOnInsert: { _id: '002-indexes' } },
      { upsert: true, session },
    );
  });
}
export async function verifyDatabase() {
  for (const id of ['001-foundation', '002-indexes']) {
    if (!(await Migration.exists({ _id: id }))) throw Error(`Database migration required: ${id}`);
  }
  for (const model of Object.values(mongoose.models)) {
    const diff = await model.diffIndexes();
    if (diff.toCreate.length) throw Error(`Database indexes required for ${model.modelName}`);
    if (diff.toDrop.length)
      console.warn(
        JSON.stringify({
          level: 'warn',
          event: 'db.unexpected_indexes',
          model: model.modelName,
          indexes: diff.toDrop,
        }),
      );
  }
}
