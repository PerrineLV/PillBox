# Lot et péremption en saisie manuelle — étude 130

**Décision proposée pour les médicaments BDPM en France**  
Retenir un contrôle de cohérence hors ligne. À la saisie, signaler une date impossible, une péremption dépassée ou un écart avec les boîtes connues. Proposer de comparer le DataMatrix de la boîte si elle en porte un lisible. Aucune source publique étudiée ne permet à PillBox d’authentifier une boîte à partir du lot et de la date.

[Ticket d’implémentation 132](https://app.notion.com/p/441d51b4ae038105a8c8d10e45926a1e) · Aucun changement applicatif dans cette étude. Les compléments sont hors périmètre.

## Ce que chaque source établit

| Source et accès | Couverture et limite |
| --- | --- |
| [BDPM, description du fichier des présentations, § 3.2](https://base-donnees-publique.medicaments.gouv.fr/docs/Contenu_et_format_des_fichiers_telechargeables_dans_la_BDM_v3.pdf#page=4) | Le fichier public `CIS_CIP_bdpm.txt` relie une présentation CIP13 à une spécialité CIS. L’import local ne contient ni inventaire des lots fabriqués ni échéance par lot. Une présentation absente du référentiel embarqué reste inconnue. |
| [ANSM, informations de sécurité](https://ansm.sante.fr/informations-de-securite/) et [exemple de rappel de quatre lots](https://ansm.sante.fr/actualites/l-thyroxin-henning-levothyroxine-50-ug-et-75ug-comprime-secable-risque-de-sous-dosage-en-principe-actif-avant-leur-peremption-pour-quatre-lots) | Les avis publics peuvent identifier une spécialité, un dosage, un conditionnement et certains lots concernés. Le périmètre dépend de chaque avis. Une absence de résultat ne prouve ni l’absence de rappel ni la validité d’un lot. Aucune interface exhaustive de validation identifiée. Ne pas automatiser une recherche nominative ni prétendre surveiller les rappels. |
| [Règlement délégué UE 2016/161](https://eur-lex.europa.eu/eli/reg_del/2016/161/2022-01-01/fra/pdf), articles 4, 10, 11 et 35, [accès des officines à France MVS](https://www.france-mvo.fr/la-connexion-des-officines-a-france-mvs/) et [gestion des alertes France MVO](https://www.france-mvo.fr/wp-content/uploads/2025/02/FMVS-Gestion-des-alertes-et-anomalies-20250124_v2.0.pdf#page=8) | Pour les conditionnements soumis à la sérialisation, le système distingue produit, lot et boîte individuelle. L’identifiant comprend notamment un numéro de série. Les professionnels habilités disposent d’un accès authentifié. Aucun accès public patient documenté dans ces sources. PillBox n’interroge ni ne désactive d’identifiant. |

## Point de départ dans PillBox

- [Saisie du stock](../src/app/inventory/new.tsx) et [règles d’inventaire](../src/domain/inventory/inventory.ts) imposent un lot non vide en saisie manuelle BDPM et une date civile réelle. Le contrôle de doublon cherche la première boîte de même CIP13 et lot avec du stock restant. Il ne compare pas toutes les dates.
- [Identification locale](datamatrix-medication-identification.md) et [parseur GS1](../src/domain/datamatrix/parse-gs1.ts) permettent de relire produit (01), lot (10) et péremption (17). Le parcours scanné autorise la modification des champs préremplis. L’origine SCAN seule ne garantit donc pas que les valeurs enregistrées correspondent encore au code.
- En [préparation](../src/domain/preparations/preparation.ts), la recherche utilise le triplet exact. Deux boîtes peuvent le partager. Ce rapprochement ne distingue pas deux exemplaires et ne permet pas de détecter un code copié.

## Comportement proposé pour le ticket 132

Les trois contrôles sont indépendants. Une concordance ne doit jamais masquer une péremption dépassée.

| Situation | Réponse attendue |
| --- | --- |
| Lot vide ou date impossible | Conserver le blocage existant. Ne pas deviner de format universel du lot, de date ou de jour absent. Le traitement GS1 du jour 00 reste réservé au champ encodé. |
| Lot saisi mais inconnu localement | Laisser enregistrer après relecture. Ne pas proposer une date par analogie. Conserver les zéros, la casse et les séparateurs internes du lot. |
| Même CIP13 et même lot dans le stock | Comparer toutes les dates disponibles, y compris si plusieurs boîtes correspondent. Afficher « Même lot déjà saisi » ou « Dates différentes pour ce lot ». Présenter les valeurs côte à côte. Aucune fusion ni correction silencieuse. Un autre CIP13, même générique, ne confirme rien. |
| DataMatrix facultatif de la boîte en main | Exiger un décodage sans erreur, un CIP13 résolu exactement, le lot et la date. Afficher « Concorde avec le DataMatrix » seulement si les trois valeurs concordent. Sinon indiquer chaque écart et demander une relecture. En cas de champ absent ou ambigu, afficher « Comparaison impossible ». |
| Date dépassée | Signaler « Boîte périmée ». Conserver la règle locale existante de stock inutilisable si la date précède le jour de référence. Tester la veille, le jour même et le lendemain. |
| Hors ligne, caméra refusée ou code illisible | Maintenir la saisie manuelle. Aucune requête, aucun contrôle distant différé. Ne rien conclure sur les rappels. |

Garder l’origine `MANUAL`. La comparaison est temporaire et s’annule dès qu’un champ ou la présentation change. Ne pas enregistrer de nouveau RAW, de numéro de série ou d’image pour ce contrôle. Ne rien envoyer dans les journaux ou à un tiers. Un résultat local ne mérite jamais le libellé « vérifié » ou « authentique ».

## OCR sur Android

[ML Kit Text Recognition](https://developers.google.com/ml-kit/vision/text-recognition/v2/android) propose un modèle latin embarqué utilisable dès la première ouverture hors ligne. Le contraste, les reflets et les caractères en relief peuvent altérer la lecture. Une confusion entre O et 0 ou entre deux dates suffit à rendre la suggestion erronée. La [politique de confidentialité du SDK](https://developers.google.com/ml-kit/terms) distingue traitement local des images et envoi de métriques techniques. Un modèle embarqué ne garantit donc pas à lui seul l’absence de trafic.

**Reporter l’OCR.** Son intérêt se limite à faciliter la copie. Avant tout essai, vérifier l’absence de télémétrie et la compatibilité avec Expo Android, puis mesurer les erreurs par champ sur des emballages de test sans étiquette personnelle. Exiger une capture volontaire, un traitement en mémoire sans conservation et une confirmation visuelle de chaque valeur. Si ces garanties manquent, garder la saisie actuelle.

## Validation

Les tests existants couvrent [date et lot](../src/domain/inventory/__tests__/inventory.test.ts) ainsi que [correspondance exacte et exclusion des boîtes périmées](../src/domain/preparations/__tests__/preparation.test.ts). Pour le ticket 132, ajouter les cas du tableau, notamment deux dates contradictoires pour le même lot et la modification après comparaison. Sur téléphone, tester en mode avion, caméra refusée puis autorisée, avec une boîte de test et une discordance volontaire.
