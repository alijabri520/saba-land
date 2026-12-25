# حزمة المشي — Walking clip

كل ملف GLB في هذا التسليم فيه ٩ مقاطع حركة، وكلها in-place (بدون إزاحة أفقية).

## المقاطع (أسماء ثابتة في كل المجسمات)
1. `Idle_2_fbx`
2. `Rifle_Idle`
3. `Rifle_Aiming_Idle`
4. `Rifle_Walk`
5. `Reloading`
6. `Firing_Rifle`
7. `Aiming_Gun_fbx`
8. `Block_With_Rifle_fbx`
9. `Walking`

`Idle_2_fbx` هو الوقوف الهادئ الافتراضي. لا تستخدم `Idle` — ذاك وضعية مشي.
`Walking` مقطوع من Mixamo ثم سُوّي تسطيح حركة الحوض الأمامية: 1.48 م صارت 0. لذلك الشخصية تمشي في مكانها وتتحرك بالكود.

## الشخصيات

| id | الاسم | الطول (م) | العظام | الملف |
|---|---|---|---|---|
| guard_swat | حارس أمني | 1.57 | 69 | `lite/Swat.glb` |
| lawyer_joe | محامي | 1.72 | 65 | `lite/Joe.glb` |
| worker_pete | عامل ورشة | 1.72 | 65 | `lite/Pete.glb` |
| citizen_james | شاب بالهودي | 1.73 | 65 | `lite/James.glb` |
| citizen_josh | مواطن بقميص | 1.72 | 65 | `lite/Josh.glb` |
| citizen_david | رجل ببولو | 1.68 | 65 | `lite/David.glb` |
| citizen_adam | شاب بترنق | 1.71 | 65 | `lite/Adam.glb` |
| citizen_leonard | رجل بملابس سوداء | 1.72 | 65 | `lite/Leonard.glb` |
| citizen_brian | شاب بتيشيرت | 1.7 | 65 | `lite/Brian.glb` |
| clerk_martha | موظفة | 1.71 | 65 | `lite/Martha.glb` |
| grandmother | جدة | 1.6 | 24 | `Grandmother_hi.glb` |

الوحدات أمتار، والمحور Y للأعلى، والقدمين على y=0. كل المجسمات rig واحد (mixamo) وعظم اليد اليمنى `mixamorig:RightHand`.
المقياس في `characters.json` وطول كل شخصية مقيس من الرأس للقدم بعد التحميل، فما تحتاج تعديل scale.

## ملاحظات
- الملفات في `lite/` كلها تحت ٢ م.ب ومضغوطة quantize مع تكسترات 512 WebP.
- ما تدمج المجسمات بـ `--join`: يكسر الـ rig (عدد العظام ينهار).
- `characters.json` فيه `walk_clip` لكل شخصية و`rig` و`hand_bone`.
