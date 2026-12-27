-- زر «زيارة المتجر» في الملف الشخصي لصاحب المتجر على WHSTO SOCIAL. يوقفه البائع من إعدادات متجره
ALTER TABLE store.stores ADD COLUMN show_on_profile boolean NOT NULL DEFAULT true;
CREATE INDEX stores_owner_profile_idx ON store.stores (owner_id) WHERE show_on_profile AND status = 'active';
