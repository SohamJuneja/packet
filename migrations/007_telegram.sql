-- T11: Telegram Mini App. Only used when TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME and TELEGRAM_APP_SHORT_NAME are set.

-- The pocket that follows a Telegram account. At most one pocket per Telegram user; NULL for web pockets.
ALTER TABLE pockets ADD COLUMN telegram_user_id INTEGER;
CREATE UNIQUE INDEX pockets_one_per_telegram_user ON pockets (telegram_user_id) WHERE telegram_user_id IS NOT NULL;

-- Who opened a share inside Telegram. One claim per Telegram user per packet, on top of one per pocket.
ALTER TABLE claims ADD COLUMN telegram_user_id INTEGER;
CREATE UNIQUE INDEX claims_one_per_telegram_user ON claims (packet_id, telegram_user_id) WHERE telegram_user_id IS NOT NULL;
