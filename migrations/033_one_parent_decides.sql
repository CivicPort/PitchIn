-- With one parent at home, that parent both posts the result and decides challenges. The app allows it only for an admin.
alter table questions drop constraint questions_check; -- it said that the resolver and the reviewer differ
