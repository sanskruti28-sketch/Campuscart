import { EventEmitter } from 'node:events';

const bus = new EventEmitter();
bus.setMaxListeners(50);

export function emitUserRevoked(userId) {
  if (userId) bus.emit('user-revoked', String(userId));
}

export function emitSessionRevoked(sessionId) {
  if (sessionId) bus.emit('session-revoked', String(sessionId));
}

export function onSessionEvents({ onUserRevoked, onSessionRevoked }) {
  if (onUserRevoked) bus.on('user-revoked', onUserRevoked);
  if (onSessionRevoked) bus.on('session-revoked', onSessionRevoked);
  return () => {
    if (onUserRevoked) bus.off('user-revoked', onUserRevoked);
    if (onSessionRevoked) bus.off('session-revoked', onSessionRevoked);
  };
}
