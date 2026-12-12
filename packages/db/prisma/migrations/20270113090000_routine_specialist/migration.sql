-- Old writers leave assignments alone. A delegated routine cannot authorize a specialist
-- to use the owner's computer, even if an old client tries to restore the approval.
ALTER TABLE "routines" ADD COLUMN "specialistProfileId" TEXT;

CREATE FUNCTION clear_delegated_computer_approval() RETURNS trigger
LANGUAGE plpgsql AS $clear$
BEGIN
  NEW."computerPromptHash" := NULL;
  RETURN NEW;
END;
$clear$;

CREATE TRIGGER routines_clear_delegated_computer_approval
BEFORE INSERT OR UPDATE ON routines
FOR EACH ROW WHEN (NEW."specialistProfileId" IS NOT NULL AND NEW."computerPromptHash" IS NOT NULL)
EXECUTE FUNCTION clear_delegated_computer_approval();
