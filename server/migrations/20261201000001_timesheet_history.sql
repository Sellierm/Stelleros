-- Historique du pointage : une ligne par création, modification ou
-- suppression d'une journée, avec son auteur et la journée avant/après
-- (JSON, même forme que l'API). Tout utilisateur connecté pouvant modifier
-- les journées des autres, c'est la seule trace de qui a changé quoi.
--
-- Nouvelle table seulement : l'ancien code (retour arrière) l'ignore.
-- Pas de clé étrangère (collations différentes en production, voir
-- timesheet_entries) ; l'historique d'une journée supprimée est conservé.

CREATE TABLE IF NOT EXISTS timesheet_history (
  id int(11) NOT NULL AUTO_INCREMENT,
  entry_id int(11) NOT NULL,
  -- Compte dont c'est la journée.
  owner_id varchar(36) NOT NULL,
  -- Date de la journée après le changement (avant, pour une suppression).
  entry_date date NOT NULL,
  action varchar(10) NOT NULL,
  author_id varchar(36) NOT NULL,
  -- Heure UTC, fixée par le serveur.
  changed_at datetime NOT NULL,
  before_data longtext DEFAULT NULL,
  after_data longtext DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_owner_date (owner_id, entry_date),
  KEY idx_entry (entry_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
