"""Garde-fou des tests (2026-12-18) : jamais la base de production.

Le .env local pointe sur Supabase (prod). Les tests remplacent `db` module par
module ; tout module oublié (ex. services/activity.log_action) écrivait
donc en prod. 36 fausses entrées « Anas / Jean-Marc DOS SANTOS » sont
apparues dans le journal d'activité de cette façon. Ici, avant tout import
du backend, la base est forcée sur un MongoDB inexistant qui répond « hors
ligne » en 0,3 s. Un accès non simulé échoue au lieu d'écrire en prod.
load_dotenv n'écrase pas une variable déjà définie."""
import os

os.environ["DB_BACKEND"] = "mongo"
os.environ["MONGO_URL"] = "mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=300&connectTimeoutMS=300"
os.environ.pop("SUPABASE_DB2_URL", None)
