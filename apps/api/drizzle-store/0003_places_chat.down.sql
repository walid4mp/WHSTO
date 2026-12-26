-- يحذف المحادثات ومواقع المتاجر ومناطق البيع ورموز البلديات (أسماؤها تبقى في العناوين)
DROP TABLE store.chat_messages, store.chats;
DROP FUNCTION store.guard_chat();
ALTER TABLE store.shipping_rates DROP CONSTRAINT shipping_rates_zones_check, DROP COLUMN zones, DROP COLUMN kind;
ALTER TABLE store.stores DROP CONSTRAINT stores_place_check, DROP COLUMN place_note, DROP COLUMN pinned, DROP COLUMN lng, DROP COLUMN lat, DROP COLUMN commune;
ALTER TABLE store.addresses DROP COLUMN commune;
