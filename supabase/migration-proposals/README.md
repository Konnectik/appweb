# Propositions de migrations bloquées

`20260930000200_activation_recovery_state.blocked.sql` conserve, sans modification,
le contenu de l'ancienne migration locale `20260930000200`. Elle n'a jamais été
appliquée en production et reste bloquée avec le lot activation : `start-segment`
strict, `end-segment`, `reconcile-network` et le patch réseau associé nécessitent
encore une validation sur un MikroTik/CHR isolé.

Lors de la reprise du lot activation :

1. vérifier les dépendances et conflits avec la migration de provisionnement
   `20260930000600_router_provisioning_state.sql` et toutes les migrations alors
   présentes en production ;
2. recopier le SQL conservé dans `supabase/migrations/` sous un nouvel horodatage
   strictement postérieur aux migrations déjà appliquées ;
3. rejouer les tests de concurrence, activation, arrêt et réconciliation ;
4. ne jamais réutiliser `20260930000200` ni réécrire l'historique distant.
